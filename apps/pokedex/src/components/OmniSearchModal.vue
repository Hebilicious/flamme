<script setup vapor lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import ItemIcon from './ItemIcon.vue';
import ItemsIndex from '../documents/ItemsIndex.gql';
import { useQuery } from '@flamme-graphql/vue';
import { useRoute, type RouteLocationRaw } from 'vue-router';
import { TYPE_NAMES } from '../../data/compact.js';
import { DEX_SIZE, formatDexNumber, normalizeSearchText } from '../../shared/dex-search.js';
import { indexSpecies, speciesRanker } from '../dex-index.js';
import { useDexNavigation } from '../dex-navigation.js';
import { loadedSpeciesList } from '../dex-types.js';
import { generationFromQuery, generationLinkQuery } from '../generation-filter.js';
import { lastSpeciesId } from '../last-species.js';
import SpeciesList from '../pages/dex/+page.gql';
import { speciesLocation } from '../species-path.js';
import { hardwareFinishes, useHardwareTheme, type HardwareTheme } from '../theme-store.js';
import { runViewTransition } from '../view-transition.js';
import { useFlammeTelemetry } from '../telemetry.js';
import InstrumentIcon, { type InstrumentIconName } from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import TypeEmblem from './TypeEmblem.vue';

const props = defineProps<{
  readonly dexTarget: RouteLocationRaw;
  readonly tools: readonly {
    readonly name: string;
    readonly to: string;
    readonly icon: InstrumentIconName;
  }[];
}>();
const emit = defineEmits<{ readonly close: []; readonly telemetry: [] }>();
const route = useRoute();
const telemetry = useFlammeTelemetry();
const navigation = useDexNavigation();
const { setTheme } = useHardwareTheme();
const { data: speciesData } = useQuery(SpeciesList, {}, { policy: 'CacheOnly' });
const list = computed(() => loadedSpeciesList(speciesData.value));
const index = computed(() => list.value?.speciesList.map(indexSpecies) ?? []);
const generation = generationFromQuery(route.query['gen']);
const search = ref('');
const active = ref(0);
const { data: bag } = useQuery(ItemsIndex, {}, { enabled: () => !!search.value.trim() });
const listId = 'omni-choices';

interface Choice {
  readonly label: string;
  readonly icon?: InstrumentIconName;
  readonly group: string;
  readonly to?: RouteLocationRaw;
  readonly id?: number;
  readonly type?: string;
  readonly itemIcon?: number;
  readonly theme?: HardwareTheme;
}

function speciesChoice(id: number, name?: string): Choice {
  return {
    label: name ?? 'Open species',
    group: 'Species',
    id,
    to: speciesLocation(id, generation, route.query),
  };
}

const choices = computed(() => {
  const input = search.value.trim();
  const text = normalizeSearchText(input);
  const matches = (label: string): boolean =>
    !input || (!!text && normalizeSearchText(label).includes(text));
  const result: Choice[] = [];
  if (!input) {
    const recent = lastSpeciesId.value;
    result.push(
      speciesChoice(recent, index.value.find(({ node }) => node.id === recent)?.node.name),
    );
  } else {
    const rank = speciesRanker(input);
    const found = index.value
      .map((entry) => ({ entry, rank: rank(entry) }))
      .filter((item) => item.rank >= 0)
      .toSorted((a, b) => a.rank - b.rank);
    const number = /^#?\d+$/.test(input) ? Number(input.replace('#', '')) : 0;
    if (number > 0 && number <= DEX_SIZE && !found.some(({ entry }) => entry.node.id === number))
      result.push(speciesChoice(number));
    for (const { entry } of found.slice(0, 8))
      result.push(speciesChoice(entry.node.id, entry.node.name));
  }
  const destinations = [
    { name: 'National Dex', icon: 'dex', to: props.dexTarget },
    {
      name: 'Species',
      icon: 'species',
      to: speciesLocation(lastSpeciesId.value, generation, route.query),
    },
    ...props.tools,
  ] as const;
  for (const destination of destinations) {
    if (matches(destination.name))
      result.push({
        label: destination.name,
        group: 'Screens',
        icon: destination.icon,
        to: destination.to,
      });
  }
  if (input) {
    for (const item of bag.value?.items.filter(({ name }) => matches(name)).slice(0, 8) ?? []) {
      result.push({
        label: item.name,
        group: 'Items',
        itemIcon: item.icon,
        to: { path: '/items', query: { item: item.slug } },
      });
    }
    for (const type of TYPE_NAMES) {
      if (matches(type))
        result.push({
          label: type,
          type,
          group: 'Types',
          to: { path: '/dex', query: { ...generationLinkQuery(generation), type } },
        });
    }
  }
  for (const finish of hardwareFinishes) {
    if (matches(finish.name) || (input && matches('theme')))
      result.push({
        label: finish.name,
        group: 'Theme',
        icon: finish.id === 'obsidian' ? 'moon' : 'sun',
        theme: finish.id,
      });
  }
  if (matches('Telemetry Lens'))
    result.push({ label: 'Telemetry Lens', icon: 'telemetry', group: 'System' });
  if (input)
    result.push({
      label: 'Filter Dex · “' + input + '”',
      icon: 'filter',
      group: 'Actions',
      to: { path: '/dex', query: { ...generationLinkQuery(generation), q: input } },
    });
  return result;
});

function close(choice?: Choice) {
  void runViewTransition(
    async () => {
      if (!choice?.to) emit('close');
      if (choice) await choose(choice);
    },
    { direction: choice?.to ? 'forward' : 'none' },
  );
}

async function choose(choice: Choice): Promise<void> {
  if (choice.theme) {
    setTheme(choice.theme);
  } else if (choice.to) {
    if (choice.id) {
      if (index.value.length && search.value.trim()) telemetry.recordLocalRead();
      await navigation.openSpecies(choice.id);
    } else await navigation.open(choice.to);
    await nextTick();
    document.querySelector<HTMLElement>('.lcd h1, .lcd h2')?.focus({ preventScroll: true });
  } else emit('telemetry');
}

watch(search, () => {
  active.value = 0;
});
function onKey(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    close(choices.value[active.value]);
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const size = choices.value.length;
  active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + size) % size;
  document.getElementById('choice-' + active.value)?.scrollIntoView?.({ block: 'nearest' });
}
</script>

<template>
  <InstrumentSheet class="omni" title="Search Pokédex" @close="close()">
    <template #heading>
      <label class="omni-input">
        <InstrumentIcon name="search" :size="22" />
        <input
          v-model="search"
          type="search"
          aria-label="Search Pokédex"
          data-testid="omni-search"
          placeholder="Name, #, type or tool"
          role="combobox"
          autocomplete="off"
          autofocus
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="listId"
          :aria-activedescendant="'choice-' + active"
          @keydown="onKey"
        />
      </label>
    </template>
    <div :id="listId" role="listbox" aria-label="Search results">
      <template v-for="(choice, i) in choices" :key="i + choice.group + choice.label">
        <p v-if="choices[i - 1]?.group !== choice.group" class="legend">{{ choice.group }}</p>
        <button
          :id="'choice-' + i"
          type="button"
          role="option"
          :aria-selected="i === active"
          class="option"
          tabindex="-1"
          @pointermove="active = i"
          @mousedown.prevent
          @click="close(choice)"
        >
          <img v-if="choice.id" :src="`/sprites/${choice.id}.png`" width="40" height="40" alt="" />
          <ItemIcon v-else-if="choice.itemIcon !== undefined" :icon="choice.itemIcon" />
          <TypeEmblem v-else-if="choice.type" :type="choice.type" :size="22" class="type-label" />
          <InstrumentIcon v-else :name="choice.icon ?? 'chevron-right'" :size="18" />
          <span>{{ choice.label }}</span>
          <small v-if="choice.id">{{ formatDexNumber(choice.id) }}</small>
        </button>
      </template>
    </div>
    <p v-if="!list" class="offline">Search by #. Open Dex to load names.</p>
  </InstrumentSheet>
</template>

<style scoped>
.omni {
  view-transition-name: omni-search;
  width: min(40rem, calc(100% - 2rem));
  margin-top: min(12dvh, 6rem);
}
.omni[open] {
  animation: none;
}
.omni :deep(.sheet-body) {
  height: min(37.5rem, 80dvh);
}
.omni :deep(.sheet-content) {
  padding: 0.75rem;
  scrollbar-gutter: stable;
}
.omni-input {
  display: flex;
  align-items: center;
  min-width: 0;
  border-radius: var(--radius);
  box-shadow: inset 0 0 0 1px var(--rail-muted);
  padding-inline: 0.625rem;
  min-height: var(--hit);
  gap: 0.625rem;
  background: var(--shell-deep);
  color: var(--rail-muted);
  flex: 1;
}
.omni-input input {
  min-height: var(--hit);
  width: 100%;
  min-width: 0;
  background: transparent;
  color: var(--on-rail);
  color-scheme: dark;
  border: 0;
  line-height: 2rem;
  outline: none;
  box-shadow: none;
}
.omni-input:focus-within {
  color: var(--signal);
  box-shadow:
    inset 0 0 0 2px var(--signal),
    0 0 8px var(--glow);
}
.omni-input input::placeholder {
  color: var(--rail-muted);
  opacity: 1;
}
.legend {
  margin: 0.75rem 0.5rem 0.25rem;
  color: var(--muted);
}
.legend:first-child {
  margin-top: 0;
}
.option {
  width: 100%;
  min-height: 3rem;
  display: grid;
  grid-template-columns: 2.5rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  text-align: left;
  padding: 0.25rem 0.75rem 0.25rem 0.25rem;
  border-radius: var(--radius);
  overflow-wrap: anywhere;
  font-weight: 600;
}
.option img {
  image-rendering: pixelated;
}
.option > :first-child {
  justify-self: center;
}
.option .type-label + span {
  text-transform: capitalize;
}
.option small {
  color: var(--muted);
  font: 500 0.8125rem var(--digits);
}
.option[aria-selected='true'] {
  background: var(--inset);
  box-shadow: inset 3px 0 var(--accent-ink);
}
@media (hover: hover) and (pointer: fine) {
  .omni-input:hover {
    color: var(--signal);
  }
  .option:hover {
    background: color-mix(in srgb, var(--type-color) 12%, var(--panel));
    box-shadow: inset 0 0 0 1px var(--accent-ink);
  }
}
.offline {
  font-size: 0.875rem;
  color: var(--muted);
}
@media (max-width: 48rem) {
  .omni {
    width: 100%;
    margin-top: auto;
  }
  .omni :deep(.sheet-head) {
    padding-inline: 0.5rem;
    gap: 0.375rem;
  }
}
</style>

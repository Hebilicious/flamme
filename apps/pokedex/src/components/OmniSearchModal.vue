<script setup vapor lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useFlamme } from '@flamme-graphql/vue';
import { useRoute, type RouteLocationRaw } from 'vue-router';
import { TYPE_NAMES } from '../../data/compact.js';
import { DEX_SIZE, formatDexNumber, normalizeSearchText } from '../../shared/dex-search.js';
import { indexSpecies, speciesRanker } from '../dex-index.js';
import { useDexNavigation } from '../dex-navigation.js';
import { loadedSpeciesList } from '../dex-types.js';
import { generationFromQuery, generationLinkQuery } from '../generation-filter.js';
import { lastSpeciesId } from '../last-species.js';
import SpeciesList from '../pages/dex/+page.gql';
import { speciesLocation, statsLocation } from '../species-path.js';
import { hardwareFinishes, useHardwareTheme, type HardwareTheme } from '../theme-store.js';
import { recordLocalRead } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import TypeEmblem from './TypeEmblem.vue';

const props = defineProps<{
  readonly dexTarget: RouteLocationRaw;
  readonly tools: readonly { readonly name: string; readonly to: string }[];
}>();
const emit = defineEmits<{ readonly close: []; readonly telemetry: [] }>();
const route = useRoute();
const navigation = useDexNavigation();
const { setTheme } = useHardwareTheme();
const client = useFlamme();
const list = loadedSpeciesList(client.readQuery(SpeciesList, {}).data);
const index = list?.speciesList.map(indexSpecies) ?? [];
const generation = generationFromQuery(route.query['gen']);
const search = ref('');
const active = ref(0);
const listId = 'omni-choices';

interface Choice {
  readonly label: string;
  readonly group: string;
  readonly to?: RouteLocationRaw;
  readonly id?: number;
  readonly type?: string;
  readonly theme?: HardwareTheme;
}

function speciesChoice(id: number, name?: string): Choice {
  return {
    label: name ?? 'Open species',
    group: 'Species',
    id,
    to: speciesLocation(id, generation),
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
    result.push(speciesChoice(recent, index.find(({ node }) => node.id === recent)?.node.name));
  } else {
    const rank = speciesRanker(input);
    const found = index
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
    { name: 'National Dex', to: props.dexTarget },
    { name: 'Species', to: speciesLocation(lastSpeciesId.value, generation) },
    ...props.tools,
    { name: 'Stats', to: statsLocation(lastSpeciesId.value, generation) },
  ];
  for (const destination of destinations) {
    if (matches(destination.name))
      result.push({ label: destination.name, group: 'Destinations', to: destination.to });
  }
  if (input) {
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
      result.push({ label: finish.name, group: 'Hardware', theme: finish.id });
  }
  if (matches('Telemetry Lens')) result.push({ label: 'Telemetry Lens', group: 'System' });
  if (input)
    result.push({
      label: 'Filter Dex for “' + input + '”',
      group: 'Actions',
      to: { path: '/dex', query: { ...generationLinkQuery(generation), q: input } },
    });
  return result;
});

async function choose(choice?: Choice): Promise<void> {
  if (!choice) return;
  emit('close');
  if (choice.theme) {
    setTheme(choice.theme);
  } else if (choice.to) {
    if (choice.id) {
      if (index.length && search.value.trim()) recordLocalRead();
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
    void choose(choices.value[active.value]);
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
  <InstrumentSheet class="omni" title="Search Pokédex" @close="emit('close')">
    <template #heading>
      <label class="omni-input">
        <InstrumentIcon name="search" :size="22" />
        <input
          v-model="search"
          type="search"
          aria-label="Search Pokédex"
          data-testid="omni-search"
          placeholder="Species, #, types, tools or themes"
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
      <template v-for="(choice, i) in choices" :key="choice.group + choice.label + choice.id">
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
          @click="choose(choice)"
        >
          <img v-if="choice.id" :src="`/sprites/${choice.id}.png`" width="40" height="40" alt="" />
          <TypeEmblem v-else-if="choice.type" :type="choice.type" :size="22" class="type-label" />
          <InstrumentIcon v-else :name="choice.theme ? 'hardware' : 'chevron-right'" :size="18" />
          <span>{{ choice.label }}</span>
          <small v-if="choice.id">{{ formatDexNumber(choice.id) }}</small>
        </button>
      </template>
    </div>
    <p v-if="!list" class="offline">
      Open the National Dex to save its name index. You can jump directly with a number.
    </p>
  </InstrumentSheet>
</template>

<style scoped>
.omni {
  width: min(40rem, calc(100% - 2rem));
  margin-top: min(12dvh, 6rem);
}
.omni-input {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 0.75rem;
  flex: 1;
}
.omni-input input {
  width: 100%;
  min-width: 0;
  background: transparent;
  border: 0;
  line-height: 2rem;
  outline: none;
  box-shadow: none;
}
.omni-input:focus-within {
  color: var(--focus);
}
.omni-input input::placeholder {
  color: var(--muted);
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
  display: flex;
  align-items: center;
  gap: 0.75rem;
  text-align: left;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius);
  overflow-wrap: anywhere;
  font-weight: 600;
}
.option img {
  image-rendering: pixelated;
}
.option span {
  text-transform: capitalize;
}
.option small {
  margin-left: auto;
  font-family: var(--digits);
}
.option[aria-selected='true'] {
  background: var(--inset);
  box-shadow: inset 4px 0 var(--key);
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
}
</style>

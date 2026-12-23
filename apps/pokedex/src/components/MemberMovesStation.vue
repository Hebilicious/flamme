<fragment lang="graphql">
fragment MemberChampionsLearnset on Species {
  id
  types
  ... @defer(label: "champions") {
    champions {
      status
      moves {
        slug
        name
        type
        damageClass
        power
        accuracy
        pp
        ...MoveTag
      }
      megaStones {
        slug
      }
    }
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useDeferred, useFragment } from '@flamme-graphql/vue';
import { normalizeSearchText } from '../../shared/dex-search.js';
import { damageIcons, moveTypes } from '../move-options.js';
import { MAX_MEMBER_MOVES } from '../saved-teams.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import DexSelect from './DexSelect.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import MoveChip from './MoveChip.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly species: MemberChampionsLearnset$key | null | undefined;
  readonly moves: readonly string[];
  readonly failed?: boolean;
}>();
const emit = defineEmits<{
  toggle: [slug: string];
  retry: [];
  count: [value: number];
}>();

const championsLoadout = useFragment(() => props.species, MemberChampionsLearnset);
const championsBoundary = useDeferred(championsLoadout, 'champions');
const search = ref('');
const type = ref('');
const loadedSpecies = computed(() => championsLoadout.data.value);
const championsData = computed(() => loadedSpecies.value?.champions);
const learnsetFailed = computed(
  () =>
    props.failed ||
    championsBoundary.failed.value ||
    Boolean(championsLoadout.errors.value?.length),
);
const learnsetPending = computed(
  () => !learnsetFailed.value && (!championsData.value || championsBoundary.pending.value),
);
const learnset = computed(
  () => new Map(championsData.value?.moves.map((move) => [move.slug, move])),
);
const notice = computed(
  () =>
    ({
      Ready: '',
      MovesPending: 'Champions moves not published yet. Showing its newest game.',
      Absent: 'Not in Pokémon Champions. Showing its newest game.',
    })[championsData.value?.status ?? 'Ready'],
);
const choices = computed(() =>
  Array.from(learnset.value.values())
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((move) => ({
      move,
      key: normalizeSearchText(move.name),
      stab:
        move.damageClass !== 'Status' &&
        move.type !== null &&
        loadedSpecies.value?.types.includes(move.type),
    })),
);
const matches = computed(() => {
  const term = normalizeSearchText(search.value);
  return choices.value.filter(
    ({ key, move }) =>
      key.includes(term) && (!type.value || move.type?.toLowerCase() === type.value),
  );
});
watch(
  () => matches.value.length,
  (count) => emit('count', count),
  { immediate: true },
);
const full = computed(() => props.moves.length >= MAX_MEMBER_MOVES);
const slots = computed(() =>
  Array.from({ length: MAX_MEMBER_MOVES }, (_, index) => {
    const slug = props.moves[index];
    return { slug, move: slug ? learnset.value.get(slug) : undefined };
  }),
);
const container = shallowRef<HTMLElement | null>(null);
const rowHeight = 64;
const virtual = useVirtualWindow({
  container,
  rowHeight,
  count: computed(() => matches.value.length),
});
const visible = computed(() => matches.value.slice(virtual.start.value, virtual.end.value));

watch([type, search], () => {
  if (container.value) container.value.scrollTop = 0;
  virtual.update();
});

async function navigate(event: KeyboardEvent, index: number) {
  const at = virtual.start.value + index;
  const steps: Record<string, number> = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: matches.value.length - 1,
  };
  const next = steps[event.key];
  if (next === undefined || next < 0 || next >= matches.value.length) return;
  event.preventDefault();
  virtual.scrollToIndex(next);
  await nextTick();
  container.value?.querySelector<HTMLElement>('[data-index="' + next + '"]')?.focus();
}
</script>

<template>
  <section class="moves-station">
    <p v-if="notice" class="notice" role="note">{{ notice }}</p>
    <div class="loadout-controls">
      <div class="moveset" role="group" aria-label="Selected moves">
        <button
          type="button"
          v-for="({ slug, move }, i) in slots"
          :key="i"
          :disabled="!slug"
          :aria-label="slug ? 'Remove ' + (move?.name ?? slug) : 'Empty move slot ' + (i + 1)"
          @click="slug && emit('toggle', slug)"
        >
          <MoveChip :move="move" :slug="slug" />
          <InstrumentIcon v-if="slug" name="close" :size="16" />
        </button>
      </div>
      <div class="find">
        <label class="field">
          <InstrumentIcon name="search" :size="18" />
          <input
            type="search"
            v-model="search"
            aria-label="Search moves"
            placeholder="Move name"
            autocomplete="off"
          />
        </label>
        <DexSelect
          aria-label="Move type"
          searchable
          :model-value="type"
          :options="moveTypes"
          @update:model-value="type = String($event)"
        />
      </div>
    </div>
    <div class="learnset-window" ref="container" aria-label="Learnset" :aria-busy="learnsetPending">
      <div v-if="!championsData && learnsetFailed" class="tool-empty" role="alert">
        Learnset unavailable.
        <button class="key" type="button" @click="emit('retry')">Retry</button>
      </div>
      <p v-else-if="learnsetPending" class="tool-empty">Loading learnset…</p>
      <div v-else-if="!matches.length" class="tool-empty">
        No matching moves
        <button type="button" class="key" @click="search = type = ''">Clear filters</button>
      </div>
      <div
        :style="{
          height: virtual.totalHeight.value + 'px',
          paddingTop: virtual.start.value * rowHeight + 'px',
        }"
      >
        <button
          type="button"
          class="move-choice"
          v-for="({ move, stab }, i) in visible"
          :key="move.slug + '/' + (virtual.start.value + i)"
          :style="{ height: rowHeight + 'px' }"
          :data-type="move.type?.toLowerCase()"
          :data-index="virtual.start.value + i"
          :aria-pressed="moves.includes(move.slug)"
          :disabled="full && !moves.includes(move.slug)"
          @keydown="navigate($event, i)"
          @click="emit('toggle', move.slug)"
        >
          <strong>{{ move.name }}</strong>
          <small class="stab" v-if="stab">STAB</small>
          <TypeBadge v-if="move.type" :type="move.type" />
          <span class="metrics">
            <InstrumentIcon :name="damageIcons[move.damageClass]" :size="16" />
            <span>{{ move.damageClass }}</span>
            <span>Pow <b>{{ move.power ?? '—' }}</b></span>
            <span>Acc <b>{{ move.accuracy === null ? '—' : move.accuracy + '%' }}</b></span>
            <span>PP <b>{{ move.pp }}</b></span>
          </span>
          <InstrumentIcon
            class="pick"
            :name="moves.includes(move.slug) ? 'check' : 'plus'"
            :size="18"
          />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.moves-station {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.notice {
  margin: 0;
  padding: 8px 12px;
  background: var(--inset);
  font: 0.8125rem/1.4 var(--body);
  color: var(--muted);
}
.loadout-controls {
  display: grid;
  gap: 12px;
  padding: 12px 12px 10px;
  border-bottom: 1px solid var(--rule);
  background: linear-gradient(150deg, var(--wash), transparent 85%), var(--deck);
}
.moveset,
.find {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.moveset button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  padding-right: 8px;
  border: 1px solid var(--divider);
  background: var(--panel);
  min-height: var(--hit);
  border-radius: var(--radius);
  box-shadow: var(--seam);
}
.moveset :deep(.move-chip) {
  height: 100%;
  font-size: 0.875rem;
  box-shadow: none;
  background: transparent;
}
.moveset :deep(.move-chip[data-type]) {
  box-shadow: inset 4px 0 var(--type-color);
}
.moveset button:disabled {
  border: 1px dashed var(--rule);
  box-shadow: none;
  opacity: 1;
}
.find {
  grid-template-columns: minmax(0, 1fr) 9.5rem;
  gap: 10px;
}
.learnset-window {
  min-height: 9rem;
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}
.move-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 5.375rem 22px;
  align-items: center;
  grid-template-rows: 1fr 1fr;
  gap: 0 8px;
  text-align: start;
  padding: 5px 12px;
  width: 100%;
  border-bottom: 1px solid var(--divider);
}
.move-choice:disabled {
  opacity: 1;
  color: var(--muted);
}
.move-choice:disabled .pick {
  visibility: hidden;
}
.move-choice strong {
  font: 650 0.925rem/1.1 var(--body);
}
.stab {
  font: 600 0.6875rem var(--digits);
  color: var(--type-fg);
}
.move-choice :deep(.type-badge) {
  grid-column: 3;
  justify-self: end;
}
.metrics {
  display: flex;
  gap: 6px;
  align-items: center;
  grid-row: 2;
  grid-column: 1 / 4;
  font: 500 0.75rem var(--body);
  color: var(--muted);
}
.metrics b {
  color: var(--ink);
  font-family: var(--digits);
}
.metrics span:nth-child(2) {
  margin-inline-end: auto;
}
.pick {
  grid-column: 4;
  grid-row: 1/3;
  justify-self: end;
}
.move-choice[aria-pressed='true'] {
  background: color-mix(in srgb, var(--type-color) 14%, var(--panel));
  box-shadow: inset 4px 0 var(--type-color);
}
@media (max-width: 30rem) {
  .moveset :deep(.move-chip) {
    font-size: 0.75rem;
  }
  .find {
    grid-template-columns: minmax(0, 1fr) 8rem;
    gap: 6px;
  }
  .find :deep(.trigger) {
    gap: 4px;
    padding-inline: 6px;
  }
  .loadout-controls {
    padding: 8px;
    gap: 8px;
  }
  .move-choice {
    padding-inline: 8px;
    gap: 0 4px;
    grid-template-columns: minmax(0, 1fr) auto auto 18px;
  }
  .metrics {
    gap: 4px;
    font-size: 0.6875rem;
  }
  .move-choice strong {
    font-size: 0.8125rem;
  }
}
</style>

<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { STAT_ALIGNMENTS } from '../../shared/champions.js';
import { normalizeSearchText } from '../../shared/dex-search.js';
import { statColumns } from '../dex-query.js';
import ChampionsItems from '../documents/ChampionsItems.gql';
import MemberLoadout from '../documents/MemberLoadout.gql';
import { damageIcons, moveTypes } from '../move-options.js';
import { MAX_MEMBER_MOVES, usePartyStore, type TeamMember } from '../party-store.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import DexSelect from './DexSelect.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import MoveChip from './MoveChip.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{ readonly member: TeamMember; readonly name: string }>();
const emit = defineEmits<{ close: [] }>();
const { toggleMemberMove, setMemberAbility, setMemberItem, setMemberAlignment } = usePartyStore();
const { data, errors, refetch } = useQuery(MemberLoadout, () => ({ id: props.member.id }));
const { data: itemData } = useQuery(ChampionsItems);
const items = computed(() => [
  { label: 'None', value: '' },
  ...(itemData.value?.items ?? [])
    .filter(({ megaSpecies }) => !megaSpecies || megaSpecies.id === props.member.id)
    .map(({ name, slug }) => ({ label: name, value: slug })),
]);
const statLabels = new Map<string, string>(statColumns.map(({ field, label }) => [field, label]));
const alignments = [
  { label: 'None', value: '' },
  ...STAT_ALIGNMENTS.map(({ name, boost, cut }) => ({
    label: name,
    value: name,
    meta: boost === cut ? 'Neutral' : '+' + statLabels.get(boost) + ' / −' + statLabels.get(cut),
  })),
];
const search = ref('');
const type = ref('');
const species = computed(() => data.value?.species);
const learnset = computed(
  () => new Map(species.value?.champions.moves.map((move) => [move.slug, move])),
);
const notice = computed(
  () =>
    ({
      Ready: '',
      MovesPending: 'Champions moves not published yet. Showing its newest game.',
      Absent: 'Not in Pokémon Champions. Showing its newest game.',
    })[species.value?.champions.status ?? 'Ready'],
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
        species.value?.types.includes(move.type),
    })),
);
const matches = computed(() => {
  const term = normalizeSearchText(search.value);
  return choices.value.filter(
    ({ key, move }) =>
      key.includes(term) && (!type.value || move.type?.toLowerCase() === type.value),
  );
});
const full = computed(() => props.member.moves.length >= MAX_MEMBER_MOVES);
const slots = computed(() =>
  Array.from({ length: MAX_MEMBER_MOVES }, (_, index) => {
    const slug = props.member.moves[index];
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
  <InstrumentSheet class="loadout" :title="name + ' loadout'" @close="emit('close')">
    <template #heading>
      <div class="identity">
        <img
          :src="'/sprites/' + member.id + '.png'"
          width="44"
          height="44"
          alt=""
          class="sprite-icon"
        />
        <h2>{{ name }}</h2>
        <span class="legend">Loadout</span>
      </div>
    </template>
    <div class="loadout-controls">
      <div class="moveset" role="group" aria-label="Selected moves">
        <button
          type="button"
          v-for="({ slug, move }, i) in slots"
          :key="i"
          :disabled="!slug"
          :aria-label="slug ? 'Remove ' + (move?.name ?? slug) : 'Empty move slot ' + (i + 1)"
          @click="slug && toggleMemberMove(member.id, slug)"
        >
          <MoveChip :move="move" :slug="slug" />
          <InstrumentIcon v-if="slug" name="close" :size="16" />
        </button>
      </div>
      <div class="setup">
        <section>
          <h3 class="legend">Ability</h3>
          <div class="abilities">
            <button
              v-for="{ ability, slot, isHidden } in species?.abilities"
              :key="slot"
              type="button"
              :title="ability.shortEffect"
              :aria-label="ability.name"
              :aria-describedby="'ability-effect-' + slot"
              :aria-pressed="member.ability === ability.slug"
              @click="
                setMemberAbility(member.id, member.ability === ability.slug ? null : ability.slug)
              "
            >
              <span>{{ ability.name }}</span>
              <small v-if="isHidden">Hidden</small>
              <span class="visually-hidden" :id="'ability-effect-' + slot"
                >{{ isHidden ? 'Hidden. ' : '' }}{{ ability.shortEffect }}</span
              >
            </button>
          </div>
        </section>
        <section>
          <h3 class="legend">Held item</h3>
          <DexSelect
            aria-label="Held item"
            searchable
            :model-value="member.item ?? ''"
            :options="items"
            @update:model-value="setMemberItem(member.id, String($event) || null)"
          />
        </section>
        <section>
          <h3 class="legend">Stat alignment</h3>
          <DexSelect
            aria-label="Stat alignment"
            searchable
            :model-value="member.alignment ?? ''"
            :options="alignments"
            @update:model-value="setMemberAlignment(member.id, String($event) || null)"
          />
        </section>
      </div>
      <p v-if="notice" class="notice" role="note">{{ notice }}</p>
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
    <div
      class="learnset-window"
      ref="container"
      aria-label="Learnset"
      :aria-busy="!data && !errors?.length"
    >
      <div v-if="!species && (data || errors?.length)" class="tool-empty" role="alert">
        Learnset unavailable.
        <button class="key" type="button" @click="refetch()">Retry</button>
      </div>
      <p v-else-if="!species" class="tool-empty">Loading learnset…</p>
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
          :key="move.slug"
          :style="{ height: rowHeight + 'px' }"
          :data-type="move.type?.toLowerCase()"
          :data-index="virtual.start.value + i"
          :aria-pressed="member.moves.includes(move.slug)"
          :disabled="full && !member.moves.includes(move.slug)"
          @keydown="navigate($event, i)"
          @click="toggleMemberMove(member.id, move.slug)"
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
            :name="member.moves.includes(move.slug) ? 'check' : 'plus'"
            :size="18"
          />
        </button>
      </div>
    </div>
    <template #actions>
      <span class="tool-meta" role="status">
        {{ member.moves.length }} / {{ MAX_MEMBER_MOVES }} moves ·
        {{ full ? 'Full' : matches.length + ' found' }}
      </span>
      <button type="button" class="key primary" @click="emit('close')">Done</button>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.loadout.sheet {
  width: min(39rem, calc(100% - 2rem));
}
.loadout :deep(.sheet-body) {
  height: min(46rem, 90dvh);
  max-height: none;
}
.loadout :deep(.sheet-content) {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 0;
  scrollbar-gutter: stable;
}
.identity {
  display: flex;
  align-items: center;
  gap: 8px;
}
.identity .legend {
  color: var(--signal);
}
.notice {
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
.setup,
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
.moveset .move-chip {
  height: 100%;
  font-size: 0.875rem;
  box-shadow: none;
  background: transparent;
}
.moveset .move-chip[data-type] {
  box-shadow: inset 4px 0 var(--type-color);
}
.moveset button:disabled {
  border: 1px dashed var(--rule);
  box-shadow: none;
  opacity: 1;
}
.setup,
.find {
  grid-template-columns: minmax(0, 1fr) 9.5rem;
  gap: 10px;
}
.setup .legend {
  color: var(--muted);
  font: 600 0.75rem/1rem var(--digits);
  margin-bottom: 5px;
}
.abilities {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 4px;
  min-height: var(--hit);
}
.abilities button {
  display: grid;
  align-content: center;
  border: 1px solid var(--rule);
  background: var(--panel);
  border-radius: var(--radius);
  font: 600 0.8125rem/1rem var(--body);
  padding-inline: 3px;
}
.abilities small {
  font: 500 0.6875rem/1rem var(--digits);
}
.abilities button[aria-pressed='true'] {
  color: var(--on-key);
  border-color: var(--key);
  background: var(--key);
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
@media (max-width: 48rem) {
  .loadout.sheet {
    width: 100%;
  }
}
@media (max-width: 36rem) {
  .setup {
    grid-template-columns: minmax(0, 1fr);
  }
  .setup section:last-child {
    display: grid;
    align-items: center;
    grid-template-columns: 1fr minmax(0, 60%);
  }
  .setup section:last-child .legend {
    margin: 0;
  }
  .abilities {
    min-height: 3.25rem;
  }
  .loadout-controls {
    gap: 8px;
    padding: 8px;
  }
  .moveset .move-chip {
    font-size: 0.75rem;
  }
  .find {
    grid-template-columns: minmax(0, 1fr) 8.125rem;
    gap: 6px;
  }
  .find :deep(.trigger) {
    gap: 4px;
    padding-inline: 6px;
  }
  .move-choice {
    padding-inline: 8px;
    gap: 0 4px;
    grid-template-columns: minmax(0, 1fr) auto auto 18px;
  }
  .metrics {
    gap: 4px;
  }
  .move-choice strong {
    font-size: 0.8125rem;
  }
}
@media (max-width: 23rem) {
  .identity .legend {
    display: none;
  }
  .metrics {
    font-size: 0.6875rem;
  }
}
@media (max-height: 41rem) {
  .loadout :deep(.sheet-body) {
    height: calc(100dvh - 4px);
  }
  .loadout :deep(.sheet-actions) {
    padding-block: 6px;
  }
}
</style>

<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { indexSpecies, speciesRanker } from '../dex-index.js';
import type { DexNode } from '../dex-types.js';
import { formatDexNumber, matchesDexSearch } from '../../shared/dex-search.js';
import type { PartyRoster$result } from '../documents/PartyRoster.gql';
import { inFavorites } from '../favorite-machine.js';
import { useFavoriteWrite } from '../favorite-write.js';
import { recordLocalRead } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly ids: readonly number[];
  readonly species: readonly (DexNode | PartyRoster$result['speciesList'][number])[];
  readonly choice?: number | null;
}>();
const emit = defineEmits<{ choose: [id: number]; reset: [] }>();
const favorite = useFavoriteWrite();
const search = ref('');
const favorites = ref(false);
const batch = 40;
const limit = ref(batch);
const toolbar = shallowRef<HTMLElement | null>(null);
const sentinel = shallowRef<HTMLElement | null>(null);
const automatic = typeof IntersectionObserver === 'function';
watch(
  sentinel,
  (target, _, onCleanup) => {
    const root = target?.closest('.sheet-content');
    if (!target || !root) return;
    if (!automatic) {
      const onScroll = () => {
        if (root.scrollHeight - root.clientHeight - root.scrollTop <= 320) limit.value += batch;
      };
      root.addEventListener('scroll', onScroll, { passive: true });
      onCleanup(() => root.removeEventListener('scroll', onScroll));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) limit.value += batch;
      },
      { root, rootMargin: '0px 0px 320px' },
    );
    observer.observe(target);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
const index = computed(() =>
  props.species.map((node) => ({
    node,
    entry: 'classification' in node ? indexSpecies(node) : null,
  })),
);
const results = computed(() => {
  const rank = speciesRanker(search.value);
  return index.value.filter(
    ({ node, entry }) =>
      (!favorites.value || inFavorites(node.id)) &&
      (entry ? rank(entry) >= 0 : matchesDexSearch(node, search.value)),
  );
});
const visible = computed(() => results.value.slice(0, limit.value).map(({ node }) => node));
watch([search, favorites], () => {
  limit.value = batch;
  const viewport = toolbar.value?.closest('.sheet-content');
  if (viewport) viewport.scrollTop = 0;
  emit('reset');
  recordLocalRead();
});
watch(results, (rows) => {
  if (props.choice && !rows.some(({ node }) => node.id === props.choice)) emit('reset');
});
</script>

<template>
  <div class="picker" ref="toolbar">
    <label class="field"
      ><InstrumentIcon name="search" :size="18" /><input
        v-model="search"
        type="search"
        autofocus
        aria-label="Search species"
        placeholder="Name or number"
    /></label>
    <button type="button" class="key" :aria-pressed="favorites" @click="favorites = !favorites">
      Favorites
    </button>
    <span class="tool-meta" role="status">
      {{ results.length.toLocaleString('en-US') }}
      {{ search.trim() || favorites ? 'matching' : 'species' }}
    </span>
  </div>
  <p v-if="!results.length" class="tool-empty">No matching species</p>
  <template v-else>
    <div class="option" v-for="s in visible" :key="s.id">
      <button
        type="button"
        :aria-label="'Choose ' + s.name"
        :aria-pressed="choice === undefined ? undefined : choice === s.id"
        :disabled="ids.includes(s.id)"
        @click="emit('choose', s.id)"
      >
        <img
          loading="lazy"
          class="sprite-icon"
          :src="'sprites' in s ? s.sprites.front : '/sprites/' + s.id + '.png'"
          alt=""
          width="48"
          height="48"
        />
        <span
          ><small class="tool-meta">{{ formatDexNumber(s.id) }}</small> {{ s.name }}
          <span class="type-line"
            ><TypeBadge v-for="type in s.types" :key="type" :type="type"
          /></span>
        </span>
        <InstrumentIcon v-if="ids.includes(s.id) || choice === s.id" name="check" :size="18" />
      </button>
      <button
        type="button"
        class="icon-key"
        :aria-label="'Favorite ' + s.name"
        :aria-pressed="inFavorites(s.id)"
        @click="favorite.write(s.id, !inFavorites(s.id))"
      >
        <InstrumentIcon name="star" :filled="inFavorites(s.id)" :size="20" />
      </button>
    </div>
    <template v-if="limit < results.length">
      <div ref="sentinel" aria-hidden="true" class="sentinel"></div>
      <button v-if="!automatic" type="button" class="key" @click="limit += batch">Load more</button>
    </template>
  </template>
</template>
<style scoped>
.picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  position: sticky;
  top: -1rem;
  margin-inline: -1rem;
  padding: 6px 1rem;
  background: var(--panel);
  z-index: 1;
}
.sentinel {
  height: 1px;
}
.picker .tool-meta {
  grid-column: 1/-1;
}
.option,
.option > button:first-child {
  display: flex;
  align-items: center;
  gap: 6px;
}
.option {
  border-top: 1px solid var(--divider);
}
.option > button:first-child {
  flex: 1;
  min-width: 0;
  padding: 6px 0;
  text-align: start;
  font-weight: 600;
}
.option > button:first-child[aria-pressed='true'] {
  box-shadow: inset 3px 0 var(--key);
  background: var(--inset);
}
.option img {
  flex: none;
  image-rendering: pixelated;
}
.option small {
  display: inline-block;
}
.option .type-line {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  margin-top: 3px;
}
.tool-meta {
  font: 500 0.8125rem/1.4 var(--digits);
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.option button:disabled {
  opacity: 0.5;
}
.option button {
  scroll-margin-block-start: 5.5rem;
  --ring-offset: -3px;
}
.option .icon-key[aria-pressed='true'] {
  color: var(--key);
}
@media (hover: hover) and (pointer: fine) {
  .option button:enabled:hover {
    background-color: var(--inset);
    box-shadow: inset 0 0 0 1px var(--accent-ink);
  }
}
</style>

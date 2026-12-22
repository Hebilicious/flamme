<script setup vapor lang="ts">
import { useFittedContent } from '../fitted-content.js';
import { computed, ref, shallowRef, watch } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { DEX_SIZE, generationLabel, matchesDexSearch } from '../../shared/dex-search.js';
import AbilitySpecies from '../documents/AbilitySpecies.gql';
import MoveLearners from '../documents/MoveLearners.gql';
import type { AbilitiesIndex$result } from '../documents/AbilitiesIndex.gql';
import type { MovesIndex$result } from '../documents/MovesIndex.gql';
import { recordLocalRead } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import SpeciesTile from './SpeciesTile.vue';
import MoveSummary from './MoveSummary.vue';

const props = defineProps<{
  readonly record: MovesIndex$result['moves'][number] | AbilitiesIndex$result['abilities'][number];
  readonly preview: boolean;
}>();
const emit = defineEmits<{ open: [] }>();
const search = ref('');
const isMove = computed(() => 'damageClass' in props.record);
const move = useQuery(
  MoveLearners,
  () => ({ slug: props.record.slug, limit: DEX_SIZE, offset: 0 }),
  { enabled: () => isMove.value && !props.preview, keepPreviousData: false },
);
const ability = useQuery(AbilitySpecies, () => ({ slug: props.record.slug }), {
  enabled: () => !isMove.value && !props.preview,
  keepPreviousData: false,
});
const detail = computed(() => (isMove.value ? move : ability));
const count = computed(() =>
  'learnerCount' in props.record ? props.record.learnerCount : props.record.speciesCount,
);
const groups = computed(() => {
  const record = props.record;
  if ('damageClass' in record) {
    const answer = move.data.value?.move;
    return answer?.slug === record.slug && answer.learners
      ? [
          {
            label: 'Learners',
            members: answer.learners.filter((s) => matchesDexSearch(s, search.value)),
          },
        ]
      : null;
  }
  const answer = ability.data.value?.ability;
  if (answer?.slug !== record.slug || !answer.species) return null;
  const matches = answer.species.filter((s) => matchesDexSearch(s, search.value));
  return [false, true]
    .map((hidden) => ({
      label: hidden ? 'Hidden' : 'Regular',
      members: matches.filter((s) =>
        s.abilities.some((slot) => slot.ability.slug === record.slug && slot.isHidden === hidden),
      ),
    }))
    .filter((group) => group.members.length);
});
const limit = ref(36);
const sentinel = shallowRef<HTMLElement | null>(null);
watch(
  sentinel,
  (target, _, onCleanup) => {
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) limit.value += 36;
      },
      { root: target.closest('.inspector'), rootMargin: '0px 0px 300px' },
    );
    observer.observe(target);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
watch(search, () => {
  limit.value = 36;
  if (groups.value) recordLocalRead();
});
const detailRows = shallowRef<HTMLElement | null>(null);
useFittedContent(detailRows, groups);
</script>
<template>
  <div class="details" ref="detailRows">
    <MoveSummary v-if="'damageClass' in record" :move="record" />
    <header v-else class="ability">
      <div class="emblem">
        <InstrumentIcon name="abilities" :size="100" />
        <span class="legend">Gen {{ generationLabel(record.generation) }}</span>
      </div>
      <div>
        <h2>{{ record.name }}</h2>
        <p>{{ record.shortEffect || 'Effect unknown' }}</p>
      </div>
    </header>
    <div class="roster-head">
      <h3>{{ count }} {{ isMove ? (count === 1 ? 'learner' : 'learners') : 'species' }}</h3>
      <label v-if="!preview && count > 1" class="field">
        <InstrumentIcon name="search" :size="18" />
        <input
          v-model="search"
          type="search"
          :aria-label="isMove ? 'Search learners' : 'Search holders'"
          placeholder="Find"
        />
      </label>
    </div>
    <button v-if="preview" type="button" class="key" @click="emit('open')">
      Show {{ isMove ? 'learners' : 'species' }}
    </button>
    <div v-else-if="!groups && detail.errors.value?.length" role="alert">
      Species unavailable.
      <button class="key" type="button" @click="detail.refetch()">Retry</button>
    </div>
    <p v-else-if="!groups && (detail.fetching.value || !detail.data.value)" class="tool-note">
      Loading species…
    </p>
    <p v-else-if="!groups?.some((group) => group.members.length)">No matching species</p>
    <div v-else class="groups" :class="{ single: count === 1 }">
      <section v-for="group in groups" :key="group.label" :aria-label="group.label">
        <h3 v-if="!isMove" class="legend">
          <InstrumentIcon :name="group.label === 'Hidden' ? 'shiny' : 'species'" :size="17" />
          {{ group.label
          }}<template v-if="group.members.length !== count"> · {{ group.members.length }}</template>
        </h3>
        <div class="holders">
          <SpeciesTile
            v-for="s in group.members.slice(0, limit)"
            :key="s.id"
            :species="s"
            :alone="count === 1"
            :to="{
              path: '/' + s.id,
              query: isMove ? { move: record.slug } : {},
              hash: isMove ? '#moves' : '',
            }"
          />
        </div>
      </section>
      <div
        v-if="groups.some((group) => group.members.length > limit)"
        :key="limit"
        ref="sentinel"
        aria-hidden="true"
      ></div>
    </div>
  </div>
</template>
<style scoped>
.details {
  display: grid;
  gap: clamp(14px, 3.5cqw, 26px);
  grid-template-columns: minmax(0, 1fr);
  font-size: 0.9375rem;
}
.ability {
  display: grid;
  grid-template-columns: minmax(80px, 23%) minmax(0, 1fr);
  gap: 4cqw;
  align-items: center;
  padding: clamp(12px, 3.5cqw, 32px);
  background:
    radial-gradient(ellipse at 0 0, var(--type-deep), transparent 70%),
    linear-gradient(130deg, var(--ink-soft), var(--rail));
  color: var(--on-rail);
  border-radius: 22px;
  border-block-end: 4px solid var(--type-color);
  box-shadow: var(--seam), var(--lift);
}
.ability h2 {
  font: 700 clamp(1.5rem, 6.5cqw, 3.25rem)/1.1 var(--display);
  letter-spacing: -0.03em;
}
.ability p {
  font-size: clamp(0.9375rem, 3cqw, 1.1875rem);
  line-height: 1.5;
  margin-block-start: 10px;
  text-wrap: pretty;
}
.emblem {
  display: grid;
  place-items: center;
  gap: 8px;
  color: var(--type-color);
}
.emblem svg {
  width: 90%;
  height: auto;
}
.roster-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
}
.roster-head .field {
  width: min(60%, 15rem);
}
.roster-head h3 {
  font: 700 clamp(1rem, 3.5cqw, 1.5rem)/1.25 var(--display);
}
.groups {
  display: grid;
  gap: 16px;
}
.groups h3 {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-block-end: 8px;
  font: 600 0.8125rem var(--digits);
  color: color-mix(in srgb, var(--accent-ink) 45%, var(--ink));
}
.holders {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(10.25rem, 100%), 1fr));
  gap: 8px;
}
.single .holders {
  grid-template-columns: minmax(0, 1fr);
}
@container detail (width < 27rem) {
  .ability {
    grid-template-columns: 60px minmax(0, 1fr);
  }
  .ability p {
    font-size: 0.875rem;
  }
  .holders {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
}
@container detail (width < 19rem) {
  .ability {
    grid-template-columns: minmax(0, 1fr);
  }
  .emblem {
    display: flex;
  }
  .emblem svg {
    width: 28px;
  }
}
[data-compact].details,
[data-compact] .groups {
  gap: 10px;
}
[data-compact] .ability {
  padding-block: 12px;
}
[data-compact] .emblem svg {
  max-width: 82px;
}
[data-compact] .holders {
  gap: 4px;
}
[data-compact] :deep(.tile:not(.alone)) {
  min-height: 54px;
}
[data-compact] :deep(.tile img) {
  max-width: 48px;
  max-height: 48px;
}
</style>

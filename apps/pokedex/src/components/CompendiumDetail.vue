<script setup vapor lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { formatDexNumber, generationLabel, matchesDexSearch } from '../../shared/dex-search.js';
import AbilitySpecies from '../documents/AbilitySpecies.gql';
import MoveLearners from '../documents/MoveLearners.gql';
import type { AbilitiesIndex$result } from '../documents/AbilitiesIndex.gql';
import type { MovesIndex$result } from '../documents/MovesIndex.gql';
import { recordLocalRead } from '../telemetry.js';
import { damageIcons } from '../move-options.js';
import InstrumentIcon from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly record: MovesIndex$result['moves'][number] | AbilitiesIndex$result['abilities'][number];
  readonly preview: boolean;
}>();
const page = ref(0);
const size = 24;
const search = ref('');
watch(
  () => props.record.slug,
  () => {
    page.value = 0;
    search.value = '';
  },
  { flush: 'sync' },
);
const isMove = computed(() => 'damageClass' in props.record);
const move = useQuery(
  MoveLearners,
  () => ({ slug: props.record.slug, limit: size, offset: page.value * size }),
  {
    enabled: () => isMove.value && !props.preview,
    keepPreviousData: false,
  },
);
const ability = useQuery(AbilitySpecies, () => ({ slug: props.record.slug }), {
  enabled: () => !isMove.value && !props.preview,
  keepPreviousData: false,
});
const detail = computed(() => (isMove.value ? move : ability));
const groups = computed(() => {
  const record = props.record;
  if ('damageClass' in record) {
    const answer = move.data.value?.move;
    return answer?.slug === record.slug && answer.learners
      ? [{ label: 'Learners', members: answer.learners }]
      : null;
  }
  const answer = ability.data.value?.ability;
  if (answer?.slug !== record.slug || !answer.species) return null;
  const matches = answer.species.filter((s) => matchesDexSearch(s, search.value));
  return [false, true].map((hidden) => ({
    label: hidden ? 'Hidden' : 'Regular',
    members: matches.filter((s) =>
      s.abilities.some((slot) => slot.ability.slug === record.slug && slot.isHidden === hidden),
    ),
  }));
});
watch(search, () => {
  if (groups.value) recordLocalRead();
});
</script>
<template>
  <div class="details">
    <template v-if="'damageClass' in props.record">
      <div class="type-line">
        <TypeBadge v-if="props.record.type" :type="props.record.type" size="md" />
        <InstrumentIcon :name="damageIcons[props.record.damageClass]" :size="18" />{{
          props.record.damageClass
        }}
      </div>
      <dl class="parameters">
        <div>
          <dt>Power</dt>
          <dd>{{ props.record.power ?? '—' }}</dd>
        </div>
        <div>
          <dt>Accuracy</dt>
          <dd>{{ props.record.accuracy === null ? '—' : props.record.accuracy + '%' }}</dd>
        </div>
        <div>
          <dt>PP</dt>
          <dd>{{ props.record.pp }}</dd>
        </div>
        <div>
          <dt>Priority</dt>
          <dd>{{ props.record.priority }}</dd>
        </div>
        <div>
          <dt>Effect chance</dt>
          <dd>{{ props.record.effectChance === null ? '—' : props.record.effectChance + '%' }}</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd>{{ props.record.target.replaceAll('-', ' ') }}</dd>
        </div>
      </dl>
    </template>
    <p v-else class="tool-meta">Gen {{ generationLabel(props.record.generation) }}</p>
    <p>{{ props.record.shortEffect }}</p>
    <p v-if="props.preview" class="tool-note">Enter · {{ isMove ? 'Learners' : 'Holders' }}</p>
    <template v-else>
      <template v-if="'damageClass' in props.record">
        <h3>{{ props.record.learnerCount }} learners</h3>
        <div class="tool-row" v-if="props.record.learnerCount > size">
          <button
            type="button"
            class="key"
            aria-label="Previous learners"
            :disabled="!page"
            @click="page--"
          >
            <InstrumentIcon name="chevron-left" :size="18" />
          </button>
          <span class="tool-meta" role="status"
            >{{ page + 1 }} / {{ Math.ceil(props.record.learnerCount / size) }}</span
          >
          <button
            type="button"
            class="key"
            aria-label="Next learners"
            :disabled="(page + 1) * size >= props.record.learnerCount"
            @click="page++"
          >
            <InstrumentIcon name="chevron-right" :size="18" />
          </button>
        </div>
      </template>
      <template v-else>
        <h3>{{ props.record.speciesCount }} species</h3>
        <label class="field"
          ><InstrumentIcon name="search" :size="18" /><input
            v-model="search"
            type="search"
            aria-label="Search holders"
            placeholder="Name or number"
        /></label>
      </template>
      <div v-if="!groups && detail.errors.value?.length" role="alert">
        Species unavailable.
        <button class="key" type="button" @click="detail.refetch()">Retry</button>
      </div>
      <p v-else-if="!groups && (detail.fetching.value || !detail.data.value)" class="tool-note">
        Loading species…
      </p>
      <p v-else-if="!groups">No matching entry.</p>
      <section v-for="group in groups" :key="group.label" :aria-label="group.label">
        <h3 v-if="!isMove">{{ group.label }} · {{ group.members.length }}</h3>
        <p v-if="!group.members.length" class="tool-note">No matching species</p>
        <div v-else class="holders">
          <NavLink
            v-for="s in group.members"
            :key="s.id"
            :to="{
              path: '/' + s.id,
              query: isMove ? { move: props.record.slug } : {},
              hash: isMove ? '#moves' : '',
            }"
          >
            <span class="species-sprite-frame"
              ><img
                class="sprite-icon"
                width="48"
                height="48"
                loading="lazy"
                :src="s.sprites.front"
                alt=""
            /></span>
            <span><small class="tool-meta">{{ formatDexNumber(s.id) }}</small>{{ s.name }}</span>
          </NavLink>
        </div>
      </section>
    </template>
  </div>
</template>
<style scoped>
.details {
  display: grid;
  gap: 14px;
  grid-template-columns: minmax(0, 1fr);
  font-size: 0.9375rem;
}
.parameters {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.parameters div {
  padding: 6px 8px;
  background: color-mix(in srgb, var(--panel) 78%, transparent);
  box-shadow: inset 0 0 0 1px var(--divider);
  border-radius: var(--radius);
}
.parameters dt {
  font-size: 0.75rem;
  color: var(--muted);
}
.parameters dd {
  font: 600 0.875rem/1.5 var(--digits);
}
.holders {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(135px, 100%), 1fr));
  gap: 6px;
  margin-top: 8px;
}
.holders a {
  display: flex;
  align-items: center;
  gap: 4px;
  font: 600 0.8125rem/1.25 var(--body);
  border: 1px solid var(--divider);
  border-radius: var(--radius);
  min-height: 62px;
}
.species-sprite-frame {
  flex: none;
  display: grid;
  place-items: center;
}
.holders small {
  display: block;
  font-size: 0.6875rem;
}
</style>

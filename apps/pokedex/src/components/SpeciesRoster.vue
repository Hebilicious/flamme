<script lang="ts">
import type { SpeciesTile$key } from './SpeciesTile.vue';

export interface RosterGroup {
  readonly label: string;
  readonly heading?: { readonly icon: 'shiny' | 'species' };
  readonly members: readonly (SpeciesTile$key & { readonly id: number; readonly name: string })[];
}
</script>

<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { matchesDexSearch } from '../../shared/dex-search.js';
import { useFlammeTelemetry } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import SpeciesTile from './SpeciesTile.vue';

const BATCH = 36;
const props = defineProps<{
  /** Known before the species are, so their places can be held. */
  readonly count: number;
  readonly noun: string;
  readonly groups: readonly RosterGroup[] | null;
  readonly loading: boolean;
  readonly to: (id: number) => RouteLocationRaw;
}>();
const emit = defineEmits<{ retry: [] }>();
const telemetry = useFlammeTelemetry();
const search = ref('');
const shown = computed(() =>
  props.groups?.flatMap((group) => {
    const members = group.members.filter((species) => matchesDexSearch(species, search.value));
    return members.length ? [{ ...group, members }] : [];
  }),
);
const limit = ref(BATCH);
const sentinel = shallowRef<HTMLElement | null>(null);
watch(
  sentinel,
  (target, _, onCleanup) => {
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) limit.value += BATCH;
      },
      { root: target.closest('.inspector'), rootMargin: '0px 0px 300px' },
    );
    observer.observe(target);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
watch(search, () => {
  limit.value = BATCH;
  if (props.groups) telemetry.recordLocalRead();
});
</script>

<template>
  <div class="roster-head">
    <h3>{{ count }} {{ noun }}</h3>
    <label v-if="count > 1" class="field">
      <InstrumentIcon name="search" :size="18" />
      <input
        v-model="search"
        type="search"
        :aria-label="'Search ' + (noun === 'species' ? 'holders' : 'learners')"
        placeholder="Find"
      />
    </label>
  </div>
  <div v-if="!shown && loading" class="holders" :class="{ single: count === 1 }" aria-hidden="true">
    <span v-for="place in Math.min(count, BATCH)" :key="place" class="place"></span>
  </div>
  <div v-else-if="!shown" role="alert">
    Species unavailable.
    <button class="key" type="button" @click="emit('retry')">Retry</button>
  </div>
  <p v-else-if="!shown.length">No matching species</p>
  <div v-else class="groups" :class="{ single: count === 1 }">
    <section v-for="group in shown" :key="group.label" :aria-label="group.label">
      <h3 v-if="group.heading" class="legend">
        <InstrumentIcon :name="group.heading.icon" :size="17" />
        {{ group.label
        }}<template v-if="group.members.length !== count"> · {{ group.members.length }}</template>
      </h3>
      <div class="holders">
        <SpeciesTile
          v-for="species in group.members.slice(0, limit)"
          :key="species.id"
          :species="species"
          :alone="count === 1"
          :to="to(species.id)"
        />
      </div>
    </section>
    <div
      v-if="shown.some((group) => group.members.length > limit)"
      :key="limit"
      ref="sentinel"
      aria-hidden="true"
    ></div>
  </div>
</template>

<style scoped>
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
  .holders {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
}
.place {
  min-height: 70px;
  border: 1px solid var(--divider);
  border-radius: 14px;
  background: var(--glass-face);
  opacity: 0.55;
}
.single .place {
  min-height: min(44dvh, 75cqw);
}
</style>

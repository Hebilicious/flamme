<script setup vapor lang="ts">
/**
 * The move stats readout (`MoveDisplay.tsx` in the example).
 *
 * The `MoveDisplay` fragment lives beside this component in `MoveDisplay.gql` and is spread by the
 * `Info` query as `...MoveDisplay`. `SpeciesMove` is keyed in `flamme.config.ts`, so the compiler
 * emits a ` $fragments` reference for each move node and this component reads its fields through
 * `useFragment`.
 *
 * `move: null` is the pending state, and it renders **the same box**: the name strip, the five stat
 * rows with their labels, and placeholder values inside them. The panel's height is therefore
 * decided by this component's own layout rather than by whether the route's documents have landed,
 * which is what makes the pending screen's geometry identical to the loaded one and a navigation
 * contribute zero layout shift.
 */
import { computed } from 'vue';

import { fragmentProp, useFragment } from '@flamme-graphql/vue';

import MoveDisplay from './MoveDisplay.gql';
import Shimmer from '../Shimmer.vue';

const props = defineProps({
  move: fragmentProp(MoveDisplay, { nullable: true }),
});

const { data, pending } = useFragment(() => props.move, MoveDisplay);

const loaded = computed(() => (pending.value ? null : data.value));
</script>

<template>
  <div class="move" data-testid="move" :data-loading="String(loaded === null)">
    <h3 class="move-name" data-testid="move-name">
      <template v-if="loaded !== null">{{ loaded.move.name }}</template>
      <Shimmer v-else class="skeleton-name" width="45%" height="1.1em" />
    </h3>
    <dl class="move-stats">
      <div class="stat">
        <dt>method</dt>
        <dd data-testid="move-method">
          <template v-if="loaded !== null">{{ loaded.method }} at {{ loaded.learned_at }}</template>
          <Shimmer v-else class="skeleton-value" width="70%" height="1.3em" />
        </dd>
      </div>
      <div class="stat">
        <dt>type</dt>
        <dd data-testid="move-type">
          <span
            v-if="loaded !== null && loaded.move.type !== null"
            class="type-pill"
            :data-type="loaded.move.type.toLowerCase()"
          >
            {{ loaded.move.type }}
          </span>
          <span v-else-if="loaded === null" class="type-pill is-pending" aria-hidden="true"
            >&#160;</span
          >
          <template v-else>—</template>
        </dd>
      </div>
      <div class="stat">
        <dt>power</dt>
        <dd data-testid="move-power">
          <template v-if="loaded !== null">{{ loaded.move.power ?? '—' }}</template>
          <Shimmer v-else class="skeleton-value" width="40%" height="1.3em" />
        </dd>
      </div>
      <div class="stat">
        <dt>accuracy</dt>
        <dd data-testid="move-accuracy">
          <template v-if="loaded !== null">{{ loaded.move.accuracy ?? '—' }}</template>
          <Shimmer v-else class="skeleton-value" width="40%" height="1.3em" />
        </dd>
      </div>
      <div class="stat">
        <dt>pp</dt>
        <dd data-testid="move-pp">
          <template v-if="loaded !== null">{{ loaded.move.pp }}</template>
          <Shimmer v-else class="skeleton-value" width="30%" height="1.3em" />
        </dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.move {
  display: grid;
  grid-template-columns: minmax(8rem, 1fr) 3fr;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.move .move-name {
  font: 700 1.125rem/1.25 var(--display);
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.move-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 16px;
  align-items: start;
}
.stat {
  display: grid;
  grid-template-columns: var(--stat-label, 5rem) minmax(0, 1fr);
  align-items: center;
}
.stat dt {
  font: 600 0.6875rem/1.6 var(--body);
  text-transform: uppercase;
  color: var(--muted);
}
.stat dd {
  font: 500 0.8125rem/1.4 var(--digits);
  margin: 0;
  overflow-wrap: anywhere;
}
.type-pill {
  text-transform: capitalize;
  color: var(--type-fg);
  font-weight: 600;
}
@media (max-width: 57rem) {
  .move {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 40rem) {
  .move-stats {
    grid-template-columns: minmax(0, 1fr);
    --stat-label: 4.5rem;
  }
}
@media (max-width: 22rem) {
  .move-stats {
    --stat-label: 3.875rem;
  }
  .stat dt {
    font-size: 0.625rem;
  }
  .stat dd {
    font-size: 0.75rem;
  }
}
</style>

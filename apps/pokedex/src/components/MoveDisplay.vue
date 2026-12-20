<script lang="ts">
/**
 * The move stats readout (`MoveDisplay.tsx` in the example).
 *
 * The `MoveDisplay` fragment is declared here, next to the component that renders it, and is spread
 * by the `Info` query as `...MoveDisplay`. `SpeciesMove` is keyed in `flamme.config.ts`, so the
 * compiler emits a ` $fragments` reference for each move node and this component reads its fields
 * through `useFragment`.
 */
import { graphql } from '$flamme';

export const MoveDisplayFragment = graphql(`
  fragment MoveDisplay on SpeciesMove {
    learned_at
    method
    move {
      name
      accuracy
      power
      pp
      type
    }
  }
`);
</script>

<script setup lang="ts">
/**
 * The readout, or its own skeleton.
 *
 * `move: null` is the pending state, and it renders **the same box**: the name strip, the five stat
 * rows with their labels, and placeholder values inside them. The panel's height is therefore
 * decided by this component's own layout rather than by whether the route's documents have landed,
 * which is what makes the pending screen's geometry identical to the loaded one and a navigation
 * contribute zero layout shift.
 *
 * The rows are a **grid with a fixed label column** (`--stat-label`), so `method`, `type`, `power`,
 * `accuracy` and `pp` all start their values at the same x, with the dot leader filling whatever the
 * label leaves.
 */
import { computed } from 'vue';

import { useFragment } from '@flamme-graphql/vue';
import type { MoveDisplay$key } from '$flamme';

import Shimmer from './Shimmer.vue';

const props = defineProps<{ readonly move: MoveDisplay$key | null }>();

const { data, pending } = useFragment(() => props.move, MoveDisplayFragment);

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
  height: 100%;
  padding: 0.3rem 0.5rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
}
.move-name {
  box-sizing: content-box;
  height: 1.1em;
  overflow: visible;
  margin: 0 0 0.2rem;
  padding-bottom: 0.1rem;
  border-bottom: 2px solid rgb(0 0 0 / 55%);
  font-family: var(--readout);
  font-size: 1.7rem;
  font-weight: 400;
  line-height: 1.1;
  letter-spacing: 0.05em;
  text-transform: capitalize;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.move-stats {
  margin: 0;
}
.stat {
  display: grid;
  grid-template-columns: var(--stat-label, 7rem) minmax(0, 1fr);
  align-items: center;
  font-family: var(--readout);
  font-size: 1.25rem;
  line-height: 1.3;
}
.stat dt {
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
}
.stat dt::after {
  content: '';
  flex: 1 1 auto;
  border-bottom: 2px dotted rgb(0 0 0 / 45%);
  transform: translateY(-0.2em);
}
.stat dd {
  margin: 0;
  padding-left: 0.35rem;
  min-width: 0;
}
.skeleton-value {
  display: block;
}
.skeleton-name {
  display: block;
  height: 1.1em;
}
.type-pill {
  display: inline-block;
  min-width: 4.8rem;
  text-align: center;
  padding: 0 0.5rem;
  border: 2px solid var(--outline);
  border-radius: 7px;
  background: var(--type-color, #a8a878);
  color: black;
  font-size: 1.1rem;
  line-height: 1.3;
  text-transform: uppercase;
  text-shadow: 0 1px 0 rgb(255 255 255 / 45%);
}
.type-pill.is-pending {
  background: transparent;
  border-color: var(--ink-faint);
}
</style>

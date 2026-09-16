<script lang="ts">
/**
 * The move stats readout (`MoveDisplay.tsx` in the example).
 *
 * The `MoveDisplay` fragment is declared here, next to the component that renders it, and is spread
 * by the `Info` query as `...MoveDisplay` (so the fragment graph is the example's). `Info` also
 * selects the same fields directly, which the example does not need: `SpeciesMove` is an **embedded**
 * type (no key field, so the compiler emits no ` $fragments` reference for the node and
 * `useFragment` cannot read it — `packages/core/src/emit.ts` drops refs below an embedded composite
 * and `packages/runtime/src/cache/write.ts` inlines the node), and `@mask_disable` cannot be used to
 * inline the fragment instead because the compiler leaves that directive in the printed `raw`, which
 * a real GraphQL server rejects. Selecting the fields in the parent is the remaining way to keep both
 * the fragment graph and a valid document. See `research/slice7-report.md` for the blocker entries.
 *
 * The document is exported so the `graphql()` tag is a real use site and not dead code.
 */
import { graphql } from '$flamme';

export const MoveDisplayFragment = graphql(`
	fragment MoveDisplay on SpeciesMove @loading {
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
import type { MoveEntry } from '../species-types.js';

defineProps<{ readonly move: MoveEntry }>();
</script>

<template>
  <!-- The original's move readout: the name on its own strip, the type as a pill, and one dotted
       leader per stat (the leaders the original padded in JavaScript are a CSS border here, so the
       readout stays text). -->
  <div class="move" data-testid="move">
    <h3 class="move-name" data-testid="move-name">{{ move.move.name }}</h3>
    <dl class="move-stats">
      <div class="stat">
        <dt>method</dt>
        <dd data-testid="move-method">{{ move.method }} at {{ move.learned_at }}</dd>
      </div>
      <div class="stat">
        <dt>type</dt>
        <dd data-testid="move-type">
          <span
            v-if="move.move.type !== null"
            class="type-pill"
            :data-type="move.move.type.toLowerCase()"
          >
            {{ move.move.type }}
          </span>
          <template v-else>—</template>
        </dd>
      </div>
      <div class="stat">
        <dt>power</dt>
        <dd data-testid="move-power">{{ move.move.power ?? '—' }}</dd>
      </div>
      <div class="stat">
        <dt>accuracy</dt>
        <dd data-testid="move-accuracy">{{ move.move.accuracy ?? '—' }}</dd>
      </div>
      <div class="stat">
        <dt>pp</dt>
        <dd data-testid="move-pp">{{ move.move.pp }}</dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.move {
  padding: 0.3rem 0.5rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
}
.move-name {
  margin: 0 0 0.2rem;
  padding-bottom: 0.1rem;
  border-bottom: 2px solid rgb(0 0 0 / 55%);
  font-family: var(--readout);
  font-size: 1.7rem;
  font-weight: 400;
  line-height: 1.1;
  letter-spacing: 0.05em;
  text-transform: capitalize;
}
.move-stats {
  margin: 0;
}
.stat {
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
  font-family: var(--readout);
  font-size: 1.25rem;
  line-height: 1.3;
}
.stat dt {
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
  flex: 0 0 auto;
}
/* the dot leader, between the label and its value */
.stat dt::after {
  content: '';
  width: 2.5rem;
  border-bottom: 2px dotted rgb(0 0 0 / 45%);
  transform: translateY(-0.2em);
}
.stat dd {
  margin: 0;
  min-width: 0;
}
.type-pill {
  display: inline-block;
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
</style>

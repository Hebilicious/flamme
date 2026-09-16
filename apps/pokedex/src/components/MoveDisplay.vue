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
/**
 * The readout, or its own skeleton.
 *
 * `move: null` is the pending state, and it renders **the same box**: the name strip, the five stat
 * rows with their labels, and placeholder values inside them. The panel's height is therefore
 * decided by this component's own layout rather than by whether the route's documents have landed,
 * which is what makes the pending screen's geometry identical to the loaded one and a navigation
 * contribute zero layout shift. A plain `Shimmer` block of an arbitrary height used to stand in for
 * the readout, and the panel grew 59px when the payload arrived (measured: 128px pending against
 * 187px loaded at 1280x900).
 *
 * The rows are a **grid with a fixed label column** (`--stat-label`), so `method`, `type`, `power`,
 * `accuracy` and `pp` all start their values at the same x, with the dot leader filling whatever the
 * label leaves. Left to themselves the five rows right-aligned their values against nothing and the
 * readout drifted row by row.
 */
import type { MoveEntry } from '../species-types.js';
import Shimmer from './Shimmer.vue';

const props = defineProps<{ readonly move: MoveEntry | null }>();
</script>

<template>
  <!-- The original's move readout: the name on its own strip, the type as a pill, and one dotted
       leader per stat (the leaders the original padded in JavaScript are a CSS border here, so the
       readout stays text). -->
  <div class="move" data-testid="move" :data-loading="String(props.move === null)">
    <h3 class="move-name" data-testid="move-name">
      <template v-if="props.move !== null">{{ props.move.move.name }}</template>
      <Shimmer v-else class="skeleton-name" width="45%" height="1.1em" />
    </h3>
    <dl class="move-stats">
      <div class="stat">
        <dt>method</dt>
        <dd data-testid="move-method">
          <template v-if="props.move !== null">{{ props.move.method }} at {{ props.move.learned_at }}</template>
          <Shimmer v-else class="skeleton-value" width="70%" height="1.3em" />
        </dd>
      </div>
      <div class="stat">
        <dt>type</dt>
        <dd data-testid="move-type">
          <span
            v-if="props.move !== null && props.move.move.type !== null"
            class="type-pill"
            :data-type="props.move.move.type.toLowerCase()"
          >
            {{ props.move.move.type }}
          </span>
          <!-- The pill is the row's height (its border and padding are what make the row taller than
               the four text rows), so the skeleton renders the same pill, empty: the non-breaking
               space keeps the line box — and therefore the row — exactly as tall as a real pill. -->
          <span v-else-if="props.move === null" class="type-pill is-pending" aria-hidden="true">&#160;</span>
          <template v-else>—</template>
        </dd>
      </div>
      <div class="stat">
        <dt>power</dt>
        <dd data-testid="move-power">
          <template v-if="props.move !== null">{{ props.move.move.power ?? '—' }}</template>
          <Shimmer v-else class="skeleton-value" width="40%" height="1.3em" />
        </dd>
      </div>
      <div class="stat">
        <dt>accuracy</dt>
        <dd data-testid="move-accuracy">
          <template v-if="props.move !== null">{{ props.move.move.accuracy ?? '—' }}</template>
          <Shimmer v-else class="skeleton-value" width="40%" height="1.3em" />
        </dd>
      </div>
      <div class="stat">
        <dt>pp</dt>
        <dd data-testid="move-pp">
          <template v-if="props.move !== null">{{ props.move.move.pp }}</template>
          <Shimmer v-else class="skeleton-value" width="30%" height="1.3em" />
        </dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.move {
  /* The readout fills the summary block it is given, so its own box is the panel's geometry. */
  height: 100%;
  padding: 0.3rem 0.5rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
}
.move-name {
  /*
   * The strip's content box is stated rather than left to its line: a text line box and the
   * skeleton's block of the same nominal height can land 1/64th of a pixel apart, and that was
   * enough to move the panel below by 0.02px when the move landed.
   */
  box-sizing: content-box;
  height: 1.1em;
  overflow: visible;
  margin: 0 0 0.2rem;
  padding-bottom: 0.1rem;
  border-bottom: 2px solid rgb(0 0 0 / 55%);
  font-family: var(--readout);
  font-size: 1.7rem;
  font-weight: 400;
  /* one line, always: a wrapped name would change the readout's height with the data, which is the
     layout shift the pending skeleton exists to prevent */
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
/*
 * One grid for all five rows: the label column is a fixed width, the leader fills what the label
 * leaves, and every value starts on the same line. `--stat-label` is one value for the whole
 * readout, which is what "consistent" means here: the rows cannot drift apart.
 */
.stat {
  display: grid;
  grid-template-columns: var(--stat-label, 7rem) minmax(0, 1fr);
  /*
   * Centred, not baseline-aligned. The two cells' boxes are the same either way a value arrives (a
   * text line box, or the skeleton's shimmer at the same height), but a baseline-aligned grid row
   * also measures each cell's **descent**, and a skeleton value is a block with no text: the browser
   * synthesizes its baseline from the block's bottom edge, so every pending row came out taller than
   * the row that replaced it. Centred, the row's height is the taller cell's box in both states,
   * which is what makes the pending readout and the loaded one the same height.
   */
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
/* the dot leader, between the label and its value */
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
  /* a block at the line's own height (the `height` prop is 1.3em, the row's line-height), so the
     cell's box is the box a text value would occupy */
  display: block;
}
.skeleton-name {
  display: block;
  /* the same height as the name's own line box, so the strip does not resize when the name lands */
  height: 1.1em;
}
.type-pill {
  display: inline-block;
  /*
   * One width for every type, so the pill's box does not change size when the real type replaces the
   * skeleton's placeholder: a `41px` "bug" and a `76px` "fighting" in the same slot made the row's
   * cell change size on the frame the move landed, which the browser records as a layout shift even
   * though nothing moved. `4.8rem` is the widest type the schema has ("electric", "fighting").
   */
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
/* The skeleton pill: the same box as a real one (its border and padding are the row's height), with
   the neutral type colour and no text. */
.type-pill.is-pending {
  background: transparent;
  border-color: var(--ink-faint);
}
</style>

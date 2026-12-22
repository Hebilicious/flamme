<fragment lang="graphql">
fragment MoveFacts on Move {
  name
  type
  damageClass
  power
  accuracy
  pp
  priority
  target
  effectChance
  shortEffect
}
</fragment>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import { damageIcons } from '../move-options.js';
import SegmentMeter from './SegmentMeter.vue';
import TypeEmblem from './TypeEmblem.vue';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{ readonly move: MoveFacts$key }>();
const { data: move } = useFragment(() => props.move, MoveFacts);
</script>
<template>
  <div v-if="move" class="move-reading" :data-type="move.type?.toLowerCase()">
    <div class="heading">
      <div class="crest">
        <TypeEmblem v-if="move.type" :type="move.type" :size="68" />
        <InstrumentIcon v-else name="moves" :size="54" />
      </div>
      <div>
        <div class="category">
          {{ move.type ?? 'Unknown type' }}
          <InstrumentIcon :name="damageIcons[move.damageClass]" :size="19" />
          {{ move.damageClass }}
        </div>
        <h2>{{ move.name }}</h2>
      </div>
    </div>
    <dl class="parameters">
      <div class="gauge">
        <dt>Power</dt>
        <dd>{{ move.power ?? '—' }}</dd>
        <SegmentMeter :value="move.power ?? 0" :max="250" />
      </div>
      <div class="gauge">
        <dt>Accuracy</dt>
        <dd>{{ move.accuracy === null ? '—' : move.accuracy + '%' }}</dd>
        <SegmentMeter :value="move.accuracy ?? 0" :max="100" />
      </div>
      <div class="gauge">
        <dt>PP</dt>
        <dd>{{ move.pp }}</dd>
        <SegmentMeter :value="move.pp" :max="40" />
      </div>
      <div class="gauge">
        <dt>Priority</dt>
        <dd>{{ move.priority > 0 ? '+' : '' }}{{ move.priority }}</dd>
        <span class="order"
          ><i v-for="value in 13" :key="value" :class="{ lit: value - 8 === move.priority }"></i
        ></span>
      </div>
      <div class="target">
        <dt>Target</dt>
        <dd>{{ move.target.replaceAll('-', ' ').replace('pokemon', 'Pokémon') }}</dd>
      </div>
      <div class="chance" v-if="move.effectChance !== null">
        <dt>Effect chance</dt>
        <dd>{{ move.effectChance }}%</dd>
      </div>
    </dl>
    <p>{{ move.shortEffect || 'Effect unknown' }}</p>
  </div>
</template>
<style scoped>
.move-reading {
  display: grid;
  gap: clamp(12px, 3cqw, 22px);
  min-width: 0;
  container: summary / inline-size;
}
.heading,
.category,
.target,
.chance {
  display: flex;
  align-items: center;
}
.heading {
  gap: 4cqw;
}
.crest {
  display: grid;
  place-items: center;
  width: clamp(62px, 19cqw, 132px);
  flex: none;
  aspect-ratio: 1;
  border-radius: 50%;
  color: var(--chip-ink);
  background: radial-gradient(
    circle at 45% 38%,
    color-mix(in srgb, var(--type-color) 60%, white),
    var(--type-color) 52%,
    var(--type-light) 70%
  );
  box-shadow:
    inset 0 0 0 2px var(--type-deep),
    inset 0 0 0 6px #fff5,
    var(--lift);
}
.crest svg {
  width: 60%;
  height: 60%;
}
.category {
  font: 600 0.8125rem/1.4 var(--digits);
  letter-spacing: 0.04em;
  color: var(--ink);
  text-transform: uppercase;
  gap: 6px;
}
.category svg {
  margin-inline-start: 6px;
}
.move-reading h2 {
  font: 700 clamp(1.375rem, 7cqw, 3.5rem)/1.1 var(--display);
  letter-spacing: -0.025em;
  margin-block: 5px 0;
  text-wrap: balance;
}
.parameters {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding: clamp(10px, 3cqw, 24px);
  gap: 14px 3cqw;
  background: linear-gradient(125deg, var(--ink-soft), var(--rail));
  border-radius: 16px;
  box-shadow: var(--seam), var(--lift);
  color: var(--on-rail);
  margin: 0;
}
.parameters dt {
  font: 600 0.8125rem/1.25 var(--body);
  color: var(--rail-muted);
}
.parameters dd {
  margin: 0;
  font: 600 clamp(1.25rem, 5cqw, 2rem)/1.45 var(--digits);
}
.parameters .gauge {
  display: grid;
  gap: 4px;
}
.gauge {
  --step: 10%;
  --meter-color: var(--type-color);
}
.order {
  display: grid;
  grid-template-columns: repeat(13, 1fr);
  background: var(--rail);
  height: 12px;
  gap: 1px;
  padding: 2px;
}
.order i {
  background: var(--ink-soft);
}
.order i:nth-child(8) {
  background: var(--rule);
}
.order i.lit {
  background: var(--type-color);
}
.target,
.chance {
  grid-column: span 2;
  gap: 8px;
  flex-wrap: wrap;
}
.parameters :is(.target, .chance) dd {
  font: 600 0.875rem/1.35 var(--body);
  color: var(--type-color);
}
.target:only-child,
.target:last-child {
  grid-column: 1/-1;
}
.move-reading p {
  font: 600 clamp(0.9375rem, 3.2cqw, 1.25rem)/1.5 var(--body);
  max-width: 68ch;
  text-wrap: pretty;
  margin: 0;
}
@container move-panel (height < 30rem) {
  .move-reading {
    gap: 8px;
  }
  .crest {
    width: clamp(54px, 100cqh - 17rem, min(18cqw, 108px));
  }
  .heading h2 {
    font-size: clamp(1.375rem, min(6cqw, 9cqh), 2.25rem);
    margin-top: 2px;
  }
  .parameters {
    padding: 10px 12px;
    gap: 6px 10px;
  }
  .gauge dd {
    font-size: clamp(1.125rem, 6cqh, 1.5rem);
  }
  .move-reading p {
    font-size: 0.9375rem;
  }
}
@container summary (width < 27rem) {
  .parameters {
    gap: 12px 2cqw;
    border-radius: 12px;
  }
  .parameters dt,
  .category {
    font-size: 0.75rem;
  }
  .parameters :is(.target, .chance) dd {
    font-size: 0.8125rem;
  }
  .target,
  .chance {
    gap: 4px;
  }
}
@container summary (width < 19rem) {
  .parameters dt {
    font-size: 0.6875rem;
  }
  .parameters dd {
    font-size: 1.0625rem;
  }
  .category {
    gap: 2px;
    font-size: 0.6875rem;
  }
}
@container move-panel (height < 20rem) {
  .parameters {
    padding-block: 7px;
    row-gap: 6px;
  }
}
</style>

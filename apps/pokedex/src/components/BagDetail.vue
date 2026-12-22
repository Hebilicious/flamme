<fragment lang="graphql">
fragment BagItem on Item {
  name
  group
  cost
  flingPower
  effect
  description
  icon
  inChampions
  megaSpecies {
    id
  }
  evolves {
    conditionText
    from {
      id
      name
    }
    to {
      id
      name
    }
  }
}
</fragment>

<script setup vapor lang="ts">
import { useFittedContent } from '../fitted-content.js';
import { computed, shallowRef } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import ItemIcon from './ItemIcon.vue';
import NavLink from './NavLink.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import SpecimenDial from './SpecimenDial.vue';

const props = defineProps<{
  readonly item: BagItem$key;
  readonly pocket: string;
}>();
const { data: item } = useFragment(() => props.item, BagItem);
const paths = computed(() => {
  const edges = item.value?.evolves ?? [];
  return Array.from(new Set(edges.map((edge) => edge.conditionText)), (condition) => ({
    condition,
    edges: edges.filter((edge) => edge.conditionText === condition),
  }));
});
const summary = computed(() => {
  if (!item.value) return '';
  const { group, evolves, effect, description } = item.value;
  if (
    group === 'Evolution' &&
    evolves.length &&
    (!effect ||
      evolves.every(({ from, to }) => effect.includes(from.name) && effect.includes(to.name)))
  )
    return description;
  return effect || description || 'No effect recorded.';
});
const detail = shallowRef<HTMLElement | null>(null);
useFittedContent(detail, paths);
</script>
<template>
  <section v-if="item" class="bag-detail" ref="detail">
    <div class="display-case">
      <div class="tray">
        <ItemIcon :icon="item.icon" />
      </div>
      <div class="ident">
        <span class="legend">{{ pocket }}</span>
        <h2>{{ item.name }}</h2>
        <span class="allowed" v-if="item.inChampions"
          ><InstrumentIcon name="abilities" :size="17" />Champions</span
        >
      </div>
    </div>
    <NavLink class="mega" v-if="item.megaSpecies" :to="'/' + item.megaSpecies.id">
      <SpecimenDial :id="item.megaSpecies.id" />
      <p>{{ summary }}</p>
      <InstrumentIcon name="chevron-right" />
    </NavLink>
    <p v-else-if="summary">{{ summary }}</p>
    <div v-for="path in paths" :key="path.condition" class="paths">
      <h3 class="legend">{{ path.condition }}</h3>
      <div class="pair" v-for="edge in path.edges" :key="edge.from.id + '/' + edge.to.id">
        <NavLink :to="'/' + edge.from.id + '#evolution'">
          <img :src="'/sprites/' + edge.from.id + '.png'" width="72" height="72" alt="" />{{
            edge.from.name
          }}
        </NavLink>
        <InstrumentIcon name="chevron-right" :size="20" />
        <NavLink :to="'/' + edge.to.id + '#evolution'">
          <img :src="'/sprites/' + edge.to.id + '.png'" width="72" height="72" alt="" />{{
            edge.to.name
          }}
        </NavLink>
      </div>
    </div>
    <dl class="item-facts" v-if="item.cost || item.flingPower">
      <div v-if="item.cost">
        <dt>Price</dt>
        <dd>₽{{ item.cost.toLocaleString('en-US') }}</dd>
      </div>
      <div v-if="item.flingPower">
        <dt>Fling power</dt>
        <dd>{{ item.flingPower }}</dd>
      </div>
    </dl>
  </section>
</template>
<style scoped>
.bag-detail {
  display: grid;
  align-content: center;
  flex: 1;
  gap: clamp(12px, 3cqh, 26px);
  padding-block: 10px;
}
.display-case,
.mega,
.pair {
  display: grid;
  align-items: center;
  gap: 3cqw;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
}
.tray {
  display: grid;
  position: relative;
  place-items: center;
  width: min(100%, 36cqh, 290px);
  justify-self: center;
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    radial-gradient(circle closest-side, var(--scene-paper), var(--aura) 82%, transparent 83%),
    repeating-conic-gradient(var(--accent-ink) 0 1deg, transparent 1deg 6deg);
  box-shadow: inset 0 0 0 1px var(--accent-ink);
}
.tray::before {
  content: '';
  position: absolute;
  inset: 5%;
  border: 2px solid var(--type-fg);
  background: radial-gradient(circle, var(--scene-paper), var(--paper) 55%, var(--type-color));
  border-radius: 50%;
}
.tray .item-icon {
  --item-size: min(35cqw, 32cqh, 250px);
  filter: drop-shadow(0 6px 3px #070c1c44);
}
.ident .legend {
  color: color-mix(in srgb, var(--accent-ink) 60%, var(--ink));
}
.ident h2 {
  font: 700 clamp(1.5rem, 7cqw, 3.6rem)/1.06 var(--display);
  text-wrap: balance;
  letter-spacing: -0.035em;
  margin-block: 8px;
}
.allowed {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font: 600 0.8125rem var(--body);
}
.item-facts,
.item-facts div {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}
.item-facts {
  gap: 8px 24px;
  font: 500 0.8125rem/1.4 var(--body);
  color: var(--muted);
}
.item-facts dd {
  color: var(--ink);
  font: 600 0.875rem var(--digits);
}
.bag-detail p {
  font: 600 clamp(1.0625rem, 3.75cqw, 1.5rem)/1.45 var(--body);
  max-width: 64ch;
  text-wrap: pretty;
}
.mega,
.pair {
  grid-template-columns: auto minmax(0, 1fr) auto;
}
.pair {
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 4px;
}
.mega,
.pair a {
  text-decoration: none;
  background: var(--glass-face);
  font-weight: 600;
  border-radius: 16px;
  box-shadow: var(--seam), var(--lift);
  border: 1px solid var(--divider);
  padding: 8px 14px;
}
.mega .specimen-dial {
  width: clamp(72px, 22cqw, 128px);
}
.mega p {
  font-size: clamp(1rem, 3.3cqw, 1.375rem);
}
.paths {
  display: grid;
  gap: 8px;
}
.pair a {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: center;
}
.pair img {
  image-rendering: pixelated;
}
@container detail (width < 32rem) {
  .pair a {
    flex-direction: column;
    gap: 0;
    font-size: 0.8125rem;
    padding: 4px;
  }
}
[data-compact].bag-detail {
  gap: 10px;
  padding-block: 4px;
}
[data-compact] .tray {
  width: min(100%, 27cqh, 200px);
}
[data-compact] .tray .item-icon {
  --item-size: min(35cqw, 24cqh, 180px);
}
[data-compact] .mega .specimen-dial {
  width: clamp(60px, 20cqw, 96px);
}
[data-compact] .pair img {
  width: 56px;
  height: 56px;
}
</style>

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
import { computed } from 'vue';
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
    return '';
  return effect || description || 'No effect recorded.';
});
</script>
<template>
  <section v-if="item" class="bag-detail">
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
    <div class="item-facts rail">
      <div>
        <span>Price</span
        ><b>{{ item.cost === null ? 'Not sold' : '₽' + item.cost.toLocaleString('en-US') }}</b>
      </div>
      <div><span>Fling power</span><b>{{ item.flingPower ?? '—' }}</b></div>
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
  </section>
</template>
<style scoped>
.bag-detail {
  display: grid;
  align-content: center;
  flex: 1;
  gap: clamp(14px, 3.8cqw, 28px);
  padding-block: 10px;
}
.display-case,
.item-facts,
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
  width: min(100%, 290px);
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
  --item-size: min(37cqw, 250px);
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
.item-facts {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-radius: 14px;
  padding: 16px 4cqw;
  background: linear-gradient(110deg, var(--ink-soft), var(--rail));
  box-shadow: var(--seam), var(--lift);
}
.item-facts div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.item-facts div + div {
  border-inline-start: 1px solid var(--rule);
  padding-inline-start: 3cqw;
}
.item-facts span {
  font-size: 0.875rem;
  color: var(--rail-muted);
}
.item-facts b {
  font: 600 clamp(1rem, 3.8cqw, 1.5rem)/1.2 var(--digits);
  color: var(--signal);
}
.bag-detail p {
  font: 600 clamp(1rem, 3.2cqw, 1.25rem)/1.5 var(--body);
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
  font-size: clamp(0.9375rem, 3.1cqw, 1.25rem);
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
  .item-facts div {
    display: grid;
  }
}
</style>

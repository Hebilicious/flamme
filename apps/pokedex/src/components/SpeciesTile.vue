<fragment lang="graphql">
fragment SpeciesTile on Species {
  id
  name
  sprites {
    front
  }
}
</fragment>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import type { RouteLocationRaw } from 'vue-router';
import { formatDexNumber } from '../../shared/dex-search.js';
import NavLink from './NavLink.vue';
import SpecimenDial from './SpecimenDial.vue';

const props = defineProps<{
  readonly species: SpeciesTile$key;
  readonly to: RouteLocationRaw;
  /** The only one listed, shown large. */
  readonly alone: boolean;
}>();
const { data: species } = useFragment(() => props.species, SpeciesTile);
</script>

<template>
  <NavLink v-if="species" class="tile" :class="{ alone }" :to="to">
    <SpecimenDial v-if="alone" :id="species.id" />
    <img
      v-else
      class="sprite-icon"
      width="62"
      height="62"
      loading="lazy"
      :src="species.sprites.front"
      alt=""
    />
    <span
      ><small class="tool-meta">{{ formatDexNumber(species.id) }}</small>{{ species.name }}</span
    >
  </NavLink>
</template>

<style scoped>
.tile {
  content-visibility: auto;
  contain-intrinsic-block-size: auto 70px;
  display: flex;
  gap: 4px;
  align-items: center;
  padding-inline: 4px 8px;
  min-width: 0;
  min-height: 70px;
  font: 600 0.875rem/1.25 var(--body);
  text-decoration: none;
  border: 1px solid var(--divider);
  border-radius: 14px;
  background: var(--glass-face);
  box-shadow: var(--seam);
}
.tile small {
  display: block;
  font-size: 0.75rem;
}
.tile img {
  flex: none;
}
.tile.alone {
  min-height: min(44dvh, 75cqw);
  padding: 20px;
  justify-content: center;
  gap: 16px;
  font: 700 clamp(1.25rem, 5cqw, 2.25rem)/1.2 var(--display);
}
.alone .specimen-dial {
  margin: 0;
  width: min(48%, 15rem);
}
@container detail (width < 27rem) {
  .tile {
  content-visibility: auto;
  contain-intrinsic-block-size: auto 70px;
    font-size: 0.8125rem;
    padding-inline: 2px;
    gap: 1px;
  }
  .tile img {
    width: 44px;
    height: 44px;
  }
}
@container detail (width < 19rem) {
  .tile {
  content-visibility: auto;
  contain-intrinsic-block-size: auto 70px;
    flex-direction: column;
    padding-block: 6px;
    text-align: center;
  }
}
</style>

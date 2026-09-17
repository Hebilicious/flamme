<script setup lang="ts">
/**
 * One evolution-chain entry (`SpeciesPreview.tsx`). It declares its own fragment, which itself
 * spreads `SpriteInfo`, so the nested masking chain `SpeciesPreview → SpriteInfo` is exercised by
 * passing this component's masked object straight to `Sprite`.
 *
 * It is the original's evolution slot: a roman numeral over a framed sprite panel, with the form's
 * name on an LCD strip under it. The numeral replaces the slot index the placeholder also renders,
 * so the slot reads `I`, `II`, `III` exactly as the reference does.
 */
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpeciesPreview$key } from '$flamme';
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';

import { generationFromQuery, GENERATION_QUERY_KEY } from '../generation-filter.js';
import { useSpeciesWarm } from '../prefetch.js';
import { preloadSprite } from '../sprite-preload.js';
import { speciesLocation } from '../species-path.js';
import { useSpriteUrl } from '../sprite-url.js';
import Display from './Display.vue';
import NavLink from './NavLink.vue';
import SpeciesPreviewPlaceholder from './SpeciesPreviewPlaceholder.vue';
import Sprite from './Sprite.vue';

const props = defineProps<{
  readonly species: SpeciesPreview$key;
  readonly number: number;
}>();

const document = graphql(`
	fragment SpeciesPreview on Species @loading {
		name
		id
		pokedexNumber
		...SpriteInfo
	}
`);

const { data, pending } = useFragment(() => props.species, document);

/**
 * Hovering this entry warms that form's page **and its sprite**.
 *
 * The entry is painting the destination's sprite already, which is what the press hands to the hero
 * (`src/sprite-slot.ts`); the warm is what puts the bitmap in the registry's decoded LRU and the
 * document in the cache, so the screen that arrives has its nameplate and its learnset ready too.
 */
const warmSpecies = useSpeciesWarm();

/**
 * The hover handler `NavLink` calls. It is guarded because the template's `form` is nullable while
 * the fragment is pending, even though the link itself only renders once it is loaded.
 */
function prefetchThisForm(): void {
  const value = form.value;
  if (value !== null) {
    warmSpecies(value.pokedexNumber);
  }
}

/**
 * The generation the reader has chosen, which the link carries on to the form's screen: the choice is
 * URL state (`src/species-path.ts`), and the chain is a way of continuing the same browsing rather
 * than of resetting the learnset.
 */
const route = useRoute();
const chosenGeneration = computed(() => generationFromQuery(route.query[GENERATION_QUERY_KEY]));

/** The loaded leaves plus the masked object `Sprite` needs, or `null` while pending. */
const form = computed(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return null;
  }
  const name = value.name;
  const pokedexNumber = value.pokedexNumber;
  if (isPending(name) || isPending(pokedexNumber)) {
    return null;
  }
  return { name, pokedexNumber, masked: value };
});

/**
 * The entry warms its **own** sprite through the app's preloader (`src/sprite-preload.ts`) once its
 * fragment is readable.
 *
 * The entry is painting that bitmap already, so this costs no network request — it is a cache read of
 * the `SpriteInfo` fragment the entry holds plus a `decode()`, and what it buys is the registry's
 * **decoded** copy: the destination species screen's own `<img>` then paints in the frame it mounts,
 * whether the reader pressed this entry or arrived some other way. The reference is the entry's own
 * (`props.species`), so the URL warmed is exactly the one the entry renders, at the species the link
 * opens.
 */
const spriteUrl = useSpriteUrl();

watch(
  form,
  (value) => {
    if (value !== null) {
      preloadSprite(spriteUrl(props.species[' $fragments'].SpriteInfo));
    }
  },
  { immediate: true },
);

/** The slot's roman numeral. There are three slots, so three literals. */
const ROMAN = ['I', 'II', 'III'] as const;
const numeral = computed(() => ROMAN[props.number - 1] ?? String(props.number));
</script>

<template>
  <SpeciesPreviewPlaceholder v-if="!form" :number="props.number" loading />
  <NavLink
    v-else
    class="preview"
    :to="speciesLocation(form.pokedexNumber, chosenGeneration)"
    :prefetch="prefetchThisForm"
  >
    <span class="preview-numeral" data-testid="preview-number">{{ numeral }}</span>
    <!-- `eager`: the chain is on screen when the species screen is, and an `<img>` that waits for an
         `IntersectionObserver` callback is an empty plate in the frames a move between species is
         animating. `EvolutionChain.vue` only swaps to these entries once their bitmaps are decoded,
         so the eager image paints in the frame it mounts. -->
    <Sprite class="preview-sprite sprite-panel" :species="form.masked" :eager="true" />
    <Display class="preview-name" :message="form.name" />
  </NavLink>
</template>

<style scoped>
.preview {
  display: flex;
  flex: 1 1 5rem;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
  color: inherit;
  padding: 0.25rem;
}
.preview-numeral {
  font-family: var(--readout);
  font-size: 1.3rem;
  line-height: 1;
  letter-spacing: 0.1em;
  text-shadow: var(--shell-light) -1px 1px;
}
.preview-sprite {
  width: 100%;
  height: 4.75rem;
  min-height: 3.5rem;
}
.preview-name {
  width: 100%;
  padding: 0 0.2rem;
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  font-size: 1.1rem;
  text-align: center;
}
/* One evolution slot is a link: hovering lights the slot's own plate, its name strip and its frame,
   and the press (from `NavLink`) moves it one pixel down. */
.preview:hover {
  background: var(--control-plate-light);
  border-radius: 0.3rem;
}
.preview:hover .preview-name {
  background: linear-gradient(14deg, var(--lcd-dim) 60%, #fff 65%);
}
.preview:hover .preview-sprite {
  border-color: var(--lcd-border);
  box-shadow: 0 0 0 2px var(--lcd-border);
}
</style>

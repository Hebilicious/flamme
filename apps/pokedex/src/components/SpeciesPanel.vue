<script setup lang="ts">
/**
 * The data panel: the favourite star, the nameplate, the sprite as the hero of the screen, the
 * species' types and the flavour text.
 *
 * It reads only what `Info` selected (the loaded species), and hands that same masked object to
 * `Sprite` and to each `SpeciesPreview`, which is where the fragment masking chain is exercised.
 *
 * The nameplate is the original's `.species-name`: one LCD strip with the name on the left and the
 * dex number on the right, letter-spaced VT323. The sprite below it is the largest element on the
 * screen — the hero — on the original's framed `.sprite-panel`, which is why the sprite is what the
 * list → species View Transition morphs.
 *
 * Its `types` slot is where the page puts `<RouterView />`: the species' types are a route group of
 * their own (`(types)/+page.vue`), so this panel stays a presentation component with no second read.
 *
 * The evolution chain is *not* here: it belongs to the moves panel, which is where the original puts
 * it (left: the species; right: what it becomes, what it learns). `EvolutionChain.vue` renders it.
 */
import { type InfoSpecies } from '../species-types.js';
import { FAVORITE_POP_CLASS } from '../favorite-feedback.js';
import Display from './Display.vue';
import Icon from './Icon.vue';
import Panel from './Panel.vue';
import Shimmer from './Shimmer.vue';
import SpeciesPreviewNumber from './SpeciesPreviewNumber.vue';
import Sprite from './Sprite.vue';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  readonly loading: boolean;
  readonly favoritePending: boolean;
  /** The sprite's `view-transition-name`: the shared element of the list → species morph. */
  readonly spriteTransitionName?: string | undefined;
  /** `true` while this species' star is popping (its own feedback, `src/favorite-feedback.ts`). */
  readonly starPopping?: boolean | undefined;
}>();

const emit = defineEmits<{ readonly toggle: []; readonly remove: [] }>();

/**
 * Right-click on the star removes the favourite. Only when there is one to remove: otherwise the
 * browser's own menu is the reader's (`preventDefault` is not called).
 */
function onContextMenu(event: MouseEvent): void {
  if (props.species?.favorite !== true) {
    return;
  }
  event.preventDefault();
  emit('remove');
}
</script>

<template>
  <Panel side="left" id="species-panel" title="Species data">
    <template #actions>
      <button
        id="favorite"
        type="button"
        class="favorite-button"
        :class="{ [FAVORITE_POP_CLASS]: props.starPopping === true }"
        data-testid="favorite"
        :disabled="props.favoritePending || props.species === null"
        @click="emit('toggle')"
        @contextmenu="onContextMenu"
      >
        <Icon name="star" :filled="props.species?.favorite === true" />
      </button>
    </template>

    <p class="nameplate">
      <Shimmer v-if="props.loading || !props.species" width="60%" height="1.4rem" />
      <Display v-else :message="props.species.name" />
      <SpeciesPreviewNumber :value="props.species?.pokedexNumber ?? '-'" />
    </p>

    <Sprite
      id="species-sprite"
      :species="props.species"
      class="species-sprite sprite-panel"
      :transition-name="props.spriteTransitionName"
    />

    <!-- The species' types are a route group (`(types)/+page.vue`), not a prop: the page renders
         its `<RouterView />` into this slot, so the section owns its document and its loader. -->
    <slot name="types" />

    <Shimmer v-if="props.loading || !props.species" width="90%" height="4rem" />
    <p v-else class="flavor-text" data-testid="flavor-text">{{ props.species.flavor_text }}</p>

  </Panel>
</template>

<style scoped>
.nameplate {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  min-height: 2.4rem;
}
.nameplate .dex-number {
  font-size: 1.5rem;
  line-height: 1;
  white-space: nowrap;
}
.nameplate .dex-number::before {
  content: 'No.';
}
.species-sprite {
  width: 100%;
  height: 10.5rem;
  min-height: 6rem;
  margin: 0.4rem 0 0;
  flex: 0 0 auto;
}
.flavor-text {
  margin: 0.4rem 0 0;
  padding: 0.35rem 0.5rem;
  min-height: 4.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  font-family: var(--readout);
  font-size: 1.3rem;
  line-height: 1.25;
}
.favorite-button {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
}
.favorite-button:disabled {
  opacity: 0.4;
  cursor: default;
}
@media (max-width: 48rem) {
  .species-sprite {
    height: 11rem;
    min-height: 6rem;
  }
  .flavor-text {
    min-height: 3.5rem;
    font-size: 1.15rem;
  }
}
</style>

<script setup vapor lang="ts">
/**
 * The data panel: the favourite star, the nameplate, the sprite as the hero of the screen, the
 * species' types and the flavour text.
 *
 * It reads only what `Info` selected (the loaded species), and hands that same masked object to
 * `Sprite` and to each `SpeciesPreview`, which is where the fragment masking chain is exercised.
 *
 * The nameplate is the original's `.species-name`: one LCD strip with the name on the left and the
 * dex number on the right, letter-spaced VT323. The name is read through the `SpeciesName` fragment
 * twice, once per binding the page's document gives it (`displayName` and `slug`): the display name
 * is the readout and the API slug its tooltip. The sprite below it is the largest element on the
 * screen — the hero — on the original's framed `.sprite-panel`.
 *
 * Its `types` slot is where the page puts the species' types row
 * (`src/components/SpeciesTypes.vue`): the chips read a fragment of the page's own document, so this
 * panel stays a presentation component with no read of its own.
 *
 * The evolution chain is *not* here: it belongs to the moves panel, which is where the original puts
 * it (left: the species; right: what it becomes, what it learns). `EvolutionChain.vue` renders it.
 */
import { computed } from 'vue';

import { type InfoSpecies } from '../species-types.js';
import { FAVORITE_POP_CLASS } from '../favorite-feedback.js';
import { statsLocation } from '../species-path.js';
import { heroPendingSprite, SPRITE_SLOT_NAME } from '../sprite-slot.js';
import Icon from './Icon.vue';
import NavLink from './NavLink.vue';
import Panel from './Panel.vue';
import Shimmer from './Shimmer.vue';
import SpeciesName from './SpeciesName/SpeciesName.vue';
import SpeciesPreviewNumber from './SpeciesPreviewNumber.vue';
import Sprite from './Sprite/Sprite.vue';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  readonly loading: boolean;
  /**
   * The value the star renders, from the favourite **state machine** (`src/favorite-machine.ts`),
   * not from `species.favorite`: the machine holds the reader's intent while a write is in flight,
   * queued or parked, and the drawer's membership is derived from the same object, so the star and
   * the drawer cannot disagree.
   */
  readonly favorite: boolean;
  /** `true` while this species' write is on the wire: the star disables itself. */
  readonly favoriteBusy: boolean;
  /** `true` when the server refused the write and it is parked with a retry. */
  readonly favoriteFailed?: boolean | undefined;
  /** `true` while this species' star is popping (its own feedback, `src/favorite-feedback.ts`). */
  readonly starPopping?: boolean | undefined;
  /** The URL's chosen generation, preserved when opening the secondary biometrics screen. */
  readonly speciesGeneration?: number | null | undefined;
}>();

/**
 * The bitmap the hero paints while its own read is in flight: the sprite of the row the reader
 * pressed, which is this species' own sprite (`heroPendingSprite`, `src/sprite-slot.ts`). A move whose
 * source was not a row leaves this `null`, and the hero shows its own placeholder instead.
 */
const pendingSprite = computed(() => heroPendingSprite.value);

const emit = defineEmits<{
  readonly toggle: [];
  readonly remove: [];
  /** The parked write, sent again. */
  readonly retry: [];
}>();

/**
 * Right-click on the star removes the favourite. Only when there is one to remove: otherwise the
 * browser's own menu is the reader's (`preventDefault` is not called).
 */
function onContextMenu(event: MouseEvent): void {
  if (!props.favorite) {
    return;
  }
  event.preventDefault();
  emit('remove');
}
</script>

<template>
  <Panel side="left" id="species-panel" title="Species data">
    <template #actions>
      <NavLink
        :to="statsLocation(props.species?.id ?? 1, props.speciesGeneration ?? null)"
        :disabled="props.species === null"
        class="stats-link"
        data-testid="stats-link"
      >
        stats
      </NavLink>
      <button
        v-if="props.favoriteFailed === true"
        type="button"
        class="favorite-retry"
        data-testid="favorite-retry"
        title="Send the refused favourite write again"
        @click="emit('retry')"
      >
        retry
      </button>
      <button
        id="favorite"
        type="button"
        class="favorite-button"
        :class="{ [FAVORITE_POP_CLASS]: props.starPopping === true }"
        data-testid="favorite"
        :data-favorite="String(props.favorite)"
        :data-state="
          props.favoriteFailed === true ? 'failed' : props.favoriteBusy ? 'writing' : 'synced'
        "
        :disabled="props.favoriteBusy || props.species === null"
        @click="emit('toggle')"
        @contextmenu="onContextMenu"
      >
        <Icon name="star" :filled="props.favorite" />
      </button>
    </template>

    <p class="nameplate">
      <Shimmer v-if="props.loading || !props.species" width="60%" height="1.4rem" />
      <SpeciesName v-else :name="props.species.displayName" :slug="props.species.slug" />
      <SpeciesPreviewNumber :value="props.species?.pokedexNumber ?? '-'" />
    </p>

    <div
      class="species-sprite-frame sprite-panel"
      :style="{ viewTransitionName: SPRITE_SLOT_NAME }"
    >
      <Sprite
        id="species-sprite"
        :species="props.species"
        class="species-sprite"
        :pending="pendingSprite"
        :eager="true"
      />
    </div>

    <slot name="types" />

    <p v-if="props.loading || !props.species" class="flavor-text is-pending" aria-hidden="true">
      <Shimmer width="90%" height="1em" />
    </p>
    <p v-else class="flavor-text settles" data-testid="flavor-text">
      {{ props.species.flavor_text }}
    </p>
  </Panel>
</template>

<style scoped>
.nameplate {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  min-height: 2.45rem;
}
.nameplate .dex-number {
  font-size: 1.5rem;
  line-height: 1;
  white-space: nowrap;
  min-width: 7ch;
  text-align: right;
}
.nameplate .dex-number::before {
  content: 'No.';
}
.species-sprite-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 10.5rem;
  min-height: 6rem;
  margin: 0.4rem 0 0;
  flex: 0 0 auto;
}
.species-sprite {
  height: 100%;
  aspect-ratio: 1 / 1;
  min-height: 0;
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
.is-pending {
  padding-top: 0.35rem;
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
.favorite-button:hover:not(:disabled) {
  background: var(--control-plate);
  border-radius: 50%;
}
.favorite-button:active:not(:disabled) {
  background: var(--lcd-dim);
  transform: scale(0.9);
}
.favorite-retry {
  display: grid;
  place-items: center;
  height: 1.6rem;
  padding: 0 0.4rem;
  border: 2px solid var(--outline);
  border-radius: 3px;
  background: var(--light-yellow);
  color: var(--ink);
  font-family: var(--readout);
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
}
.favorite-retry:hover {
  background: var(--lcd);
}
.favorite-retry:active {
  background: var(--lcd-dim);
}
.stats-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 1.6rem;
  padding: 0 0.45rem;
  border: 2px solid var(--ink-soft);
  border-radius: 3px;
  background: var(--ink-soft);
  color: white;
  font-family: var(--readout);
  font-size: 1rem;
  line-height: 1;
  text-transform: uppercase;
  user-select: none;
}
.stats-link:hover {
  background: var(--lcd);
  color: var(--ink);
}
.stats-link:active {
  background: var(--lcd-dim);
  color: var(--ink);
}
.stats-link[data-disabled='true'] {
  opacity: 0.4;
}
@media (max-width: 48rem) {
  .species-sprite-frame {
    height: 11rem;
    min-height: 6rem;
  }
  .flavor-text {
    min-height: calc(6 * 1.25em + 0.7rem + 6px);
    font-size: 1.15rem;
  }
}
</style>

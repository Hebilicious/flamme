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
import { heroPendingSprite, SPRITE_SLOT_NAME } from '../sprite-slot.js';
import Display from './Display.vue';
import Icon from './Icon.vue';
import Panel from './Panel.vue';
import Shimmer from './Shimmer.vue';
import SpeciesPreviewNumber from './SpeciesPreviewNumber.vue';
import Sprite from './Sprite.vue';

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
      <!-- The parked write's retry. It sits in the panel's head, which reserves its height whether or
           not the button is rendered, so a refusal appears as a word rather than as a shift. -->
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
        :data-state="props.favoriteFailed === true ? 'failed' : props.favoriteBusy ? 'writing' : 'synced'"
        :disabled="props.favoriteBusy || props.species === null"
        @click="emit('toggle')"
        @contextmenu="onContextMenu"
      >
        <Icon name="star" :filled="props.favorite" />
      </button>
    </template>

    <p class="nameplate">
      <Shimmer v-if="props.loading || !props.species" width="60%" height="1.4rem" />
      <Display v-else class="settles" :message="props.species.name" />
      <SpeciesPreviewNumber :value="props.species?.pokedexNumber ?? '-'" />
    </p>

    <!-- The framed slot is the **frame**; the sprite inside it is a square that tightly wraps the
         bitmap, so the hero keeps the sprite's own aspect whatever the panel's width is.

         The sprite square is also the app's **one named element** for a view transition
         (`SPRITE_SLOT_NAME`, `src/sprite-slot.ts`): it is the destination of every move into a
         species screen, and on a species → species move it is the source as well (the hero the reader
         is leaving). The name is bound rather than declared in CSS so the tests can read it, and it is
         on the square rather than on the wide frame: naming the frame once made the browser scale a
         578x168 picture of the panel into a row.

         It is bound **from the first paint**, before the route's documents answer, because the slot's
         geometry does not depend on them: the box is the same 10.5rem frame whether the readouts
         beside it are skeletons or data. A name that only appeared once the payload landed would leave
         a cold navigation with no destination to fly into.

         Two things make sure the slot has a **bitmap** in it at the moment the browser captures it,
         because an empty slot is a frame moving rather than a sprite growing:
         `:pending` is the source row's own bitmap (this species' sprite, decoded in this document)
         for as long as the route's documents are in flight, and `eager` puts the slot's own `<img>` in
         the DOM in the frame it mounts instead of waiting for an `IntersectionObserver` callback that
         arrives after the snapshot. -->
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

    <!-- The species' types are a fragment of the page's own document
         (`src/components/SpeciesTypes.vue`), not a prop: the page renders that component into this
         slot, and it reserves the row's height while the species is absent, so the readouts below it
         do not move when the chips land. -->
    <slot name="types" />

    <!-- The flavour readout, or its own skeleton: **the same box either way**, so the pending screen
         and the loaded one have the same geometry (the panel's height is what a navigation would
         otherwise shift). -->
    <p v-if="props.loading || !props.species" class="flavor-text is-pending" aria-hidden="true">
      <Shimmer width="90%" height="1em" />
    </p>
    <p v-else class="flavor-text settles" data-testid="flavor-text">{{ props.species.flavor_text }}</p>

  </Panel>
</template>

<style scoped>
/*
 * Every readout in this panel reserves its height, pending or loaded: the nameplate, the sprite slot
 * and the flavour box are the same size before the route's documents land as after. Only the pixels
 * inside them change. That is the whole layout-shift rule for this screen.
 */
.nameplate {
  display: flex;
  /* Centred, not baseline-aligned: the pending name is a shimmer (an inline box whose baseline is
     its own bottom edge) and the loaded one is a text line, so a baseline-aligned number sat 2px
     lower while the name was in flight. Centred, the number's position depends only on its own box,
     which is the same in both states. */
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  /* 2.45rem is the loaded line's own height (a 1.6rem name at line-height 1.1 plus the padding and
     the border): a `min-height` below it made the strip 0.6px shorter while pending, which the
     browser counted as a shift of everything under it. */
  min-height: 2.45rem;
}
.nameplate .dex-number {
  font-size: 1.5rem;
  line-height: 1;
  white-space: nowrap;
  /*
   * The number's box is reserved at the widest value the dex can hold ("No." plus four digits, 7ch
   * of VT323's tabular figures) and the text is right-aligned inside it. The pending screen shows a
   * dash where the number will be, and a box that followed that dash moved its own left edge — and
   * the name beside it — the moment the payload landed.
   */
  min-width: 7ch;
  text-align: right;
}
.nameplate .dex-number::before {
  content: 'No.';
}
/*
 * The hero slot: a framed panel as wide as the panel, with the sprite's own square box centred in it.
 *
 * The square keeps the sprite at the sprite's own aspect: naming the whole wide slot once made the
 * browser scale a 578x168 picture of the panel down to a 52px row, which was the "random zoom" this
 * app had. The square is the app's one named element (`src/sprite-slot.ts`), and the name is
 * bound in the template rather than declared here.
 */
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
/*
 * The flavour readout.
 *
 * On a desk the box is as tall as its text: nothing is below it in the panel, so a taller line does
 * not move another element and the measured layout shift is zero either way.
 *
 * On a phone the two panels are stacked, so anything the left panel grows by pushes the whole moves
 * panel down. There the box is reserved at the **tallest wrap the dataset can produce**, measured
 * over all 1025 flavour texts at the width this panel holds on a 390px screen: six lines. The
 * `calc()` states that count and the line metrics rather than a bare pixel value.
 */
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
  /* the skeleton line sits where the first line of text will be */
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
/* The star's own interaction: the plate the app's icon buttons share, and a press that shrinks it
   (the pop keyframe remains the *write's* feedback, not the press's). */
.favorite-button:hover:not(:disabled) {
  background: var(--control-plate);
  border-radius: 50%;
}
.favorite-button:active:not(:disabled) {
  background: var(--lcd-dim);
  transform: scale(0.9);
}
/*
 * The retry slab. It is the panel head's second control and it is short (1.6rem against the head's
 * 2.5rem reserved height), so a refusal appearing changes a word on the strip rather than moving the
 * readouts under it. A refused write is the one state the reader has to be able to act on.
 */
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
@media (max-width: 48rem) {
  .species-sprite-frame {
    height: 11rem;
    min-height: 6rem;
  }
  /* One column: the flavour box is reserved at six lines (its tallest wrap in the dataset at this
     width), so the moves panel below it does not move when the text lands. */
  .flavor-text {
    min-height: calc(6 * 1.25em + 0.7rem + 6px);
    font-size: 1.15rem;
  }
}
</style>

<script setup lang="ts">
/**
 * The front sprite, declared next to the component that reads it (`Sprite.tsx` in the example).
 * The fragment is colocated through `graphql()`; the parent passes its own masked object, so this
 * component can only see `name` and `sprites.front` (REQ-2.3).
 *
 * `useFragment` returns the fragment's `$data`, whose leaves are `LoadingType | T` (a fragment read
 * can mix a loaded field with a pending one, §9.2). `isPending` is the predicate that narrows a leaf
 * to its loaded branch, so the computed below is where the narrowing happens once (§8.7).
 *
 * ## A placeholder, then a decoded sprite
 *
 * Three rules make the sprite panels behave while the list moves:
 *
 * - the `<img>` states its intrinsic size (96x96), so the panel never resizes when the bytes arrive;
 * - the sprite is painted only once `decode()` says the bitmap is ready. `@load` means the bytes
 *   arrived, which is not the same moment as "there is a bitmap to paint", and painting an undecoded
 *   image is one of the ways a fast scroll shows blank panels. Until then a placeholder holds the
 *   panel;
 * - the image is **not requested at all until the panel has been on screen for a moment**. A fling
 *   through the dex mounts four hundred rows, and requesting four hundred sprites queues them all
 *   ahead of the twenty the reader is actually looking at: the browser's six connections then deliver
 *   the visible sprites seconds later, which is the "sprites are missing when scrolled into view" the
 *   reader sees. A row that is only passing through never asks for anything; a row the reader has
 *   stopped on asks immediately. The placeholder is what makes waiting acceptable.
 */
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import Shimmer from './Shimmer.vue';

const props = defineProps<{
  readonly species: SpriteInfo$key | null;
  readonly id?: string;
  readonly className?: string;
  /**
   * The `view-transition-name` the sprite **slot** carries, which is what makes it a shared element:
   * the list row's slot and the species screen's slot register the same name, so the browser morphs
   * one into the other instead of cross-fading the two screens. `undefined` (the default) opts out.
   *
   * The name is on the slot, not on the `<img>` inside it. A **cold** move (the route's documents
   * load in the background) arrives with its data still in flight, so the target's `<img>` does not
   * exist yet when the browser takes its snapshots; naming the image would leave the two sides with
   * nothing to pair and the morph would silently not happen. The slot is there from the first render
   * on both sides, so the frame travels from the row into the panel and the payload fills it.
   */
  readonly transitionName?: string | undefined;
}>();

const document = graphql(`
	fragment SpriteInfo on Species @loading {
		name
		sprites {
			front
		}
	}
`);

const { data, pending } = useFragment(() => props.species, document);

/** The loaded leaves, or `null` while the read is a placeholder. */
const info = computed(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return null;
  }
  const name = value.name;
  const front = value.sprites.front;
  if (isPending(name) || isPending(front)) {
    return null;
  }
  return { name, front };
});

/** How long a panel must stay on screen before its sprite is worth fetching. */
const DWELL_MS = 120;

/** How far outside the viewport a panel counts as on screen, so it is ready as it scrolls in. */
const NEAR_MARGIN = '160px 0px';

/**
 * `true` once the panel has been on screen long enough for its sprite to be worth fetching.
 *
 * A browser without `IntersectionObserver` (jsdom, an old engine) never learns that it is visible,
 * and "never load" is not a useful default: there it is `true` from the first render, so the image
 * is part of the initial DOM rather than a second pass.
 */
const shouldLoad = ref(typeof IntersectionObserver === 'undefined');

/** `true` once the bitmap is in memory and paintable. */
const decoded = ref(false);

/** `true` when the file itself is missing, so the panel keeps a placeholder instead of a broken icon. */
const broken = ref(false);

// A new species is a new image: the old bitmap must not stand in for it.
watch(
  () => info.value?.front,
  () => {
    decoded.value = false;
    broken.value = false;
  },
);

/**
 * `decode()` is the promise that says the bitmap is ready. A browser without it (or a decode that
 * rejects because the image is broken) still gets a painted image: showing it is better than hiding
 * it forever.
 */
function onLoad(event: Event): void {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || typeof image.decode !== 'function') {
    decoded.value = true;
    return;
  }
  image.decode().then(
    () => {
      decoded.value = true;
      return true;
    },
    () => {
      // a decode that rejects (a broken file, a browser without a decoder for it) still gets the
      // element painted: showing a sprite that loaded is better than hiding it forever
      decoded.value = true;
      return false;
    },
  );
}

function onError(): void {
  broken.value = true;
}

/**
 * The panel element and its visibility watch. The observer only decides *when* to ask for the image;
 * the request itself is the `<img>` the template renders once the panel has dwelt.
 *
 * A test environment without `IntersectionObserver` (jsdom) loads immediately: the component has no
 * way to know it is visible, and "never load" is not a useful default.
 */
const root = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;
let dwell: ReturnType<typeof setTimeout> | null = null;

/** Starts the countdown; the sprite is fetched only if the panel is still on screen when it ends. */
function beginDwell(): void {
  if (shouldLoad.value || dwell !== null) {
    return;
  }
  dwell = setTimeout(() => {
    dwell = null;
    shouldLoad.value = true;
    // the image is on its way: the visibility watch has done its job
    observer?.disconnect();
    observer = null;
  }, DWELL_MS);
}

/** The panel left the screen before its dwell ended: it was passing through, so nothing is fetched. */
function cancelDwell(): void {
  if (dwell !== null) {
    clearTimeout(dwell);
    dwell = null;
  }
}

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined' || root.value === null) {
    shouldLoad.value = true;
    return;
  }
  observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (entry === undefined) {
        return;
      }
      if (entry.isIntersecting) {
        beginDwell();
      } else {
        cancelDwell();
      }
    },
    { rootMargin: NEAR_MARGIN },
  );
  observer.observe(root.value);
});

onBeforeUnmount(() => {
  cancelDwell();
  observer?.disconnect();
  observer = null;
});

/**
 * A cached image can be complete before Vue attached the `load` listener (a remount of a row whose
 * sprite the browser already holds), and a missed event would leave the panel hidden forever. The
 * element is checked once on mount as well as on `load`.
 */
const image = ref<HTMLImageElement | null>(null);
onMounted(() => {
  if (image.value?.complete === true && image.value.naturalWidth > 0) {
    decoded.value = true;
  }
});
</script>

<template>
  <div
    ref="root"
    :id="props.id"
    class="sprite"
    :class="props.className"
    :data-ready="String(decoded)"
    :style="props.transitionName ? { viewTransitionName: props.transitionName } : undefined"
  >
    <!-- The read has no species yet: the fragment's own skeleton. -->
    <Shimmer v-if="info === null" width="60%" height="60%" radius="4px" background="transparent" />
    <!-- The species is known and its bitmap is not: a checker placeholder at the image's own size,
         so the panel shows a sprite-shaped slot rather than nothing at all. -->
    <span v-else-if="!decoded || broken" class="sprite-placeholder" aria-hidden="true"></span>
    <img
      v-if="info !== null && shouldLoad"
      ref="image"
      class="sprite-image"
      :class="{ 'is-hidden': !decoded || broken }"
      :src="info.front"
      :alt="`${info.name} sprite`"
      width="96"
      height="96"
      decoding="async"
      fetchpriority="high"
      draggable="false"
      @load="onLoad"
      @error="onError"
    />
  </div>
</template>

<style scoped>
.sprite {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 6rem;
}
.sprite-image {
  /* the sprite fills its panel, as the original's does (`height: 100%` on a 102px slot); the
     intrinsic 96x96 attributes keep the box stable before the bytes arrive */
  width: 100%;
  height: 100%;
  object-fit: contain;
  /* the pixel art the original renders, upscaled crisply */
  image-rendering: pixelated;
  /* a decode that completes after the panel is on screen fades the sprite in rather than popping */
  transition: opacity 120ms ease;
}
/* the decoded placeholder: a transparency checker, dimmed, at the image's own size */
.sprite-placeholder {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(45deg, rgb(0 0 0 / 6%) 25%, transparent 25% 75%, rgb(0 0 0 / 6%) 75%),
    linear-gradient(45deg, rgb(0 0 0 / 6%) 25%, transparent 25% 75%, rgb(0 0 0 / 6%) 75%);
  background-position:
    0 0,
    6px 6px;
  background-size: 12px 12px;
}
.sprite-image.is-hidden {
  opacity: 0;
}
</style>

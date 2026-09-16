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
 * ## A decoded sprite, and a checker only for a failure
 *
 * Three rules make the sprite panels behave while the list moves:
 *
 * - the `<img>` states its intrinsic size (96x96), so the panel never resizes when the bytes arrive;
 * - the sprite is painted only once `decode()` says the bitmap is ready. `@load` means the bytes
 *   arrived, which is not the same moment as "there is a bitmap to paint", and painting an undecoded
 *   image is one of the ways a fast scroll shows blank panels. Until then the panel shows its own
 *   frame, and the sprite fades in;
 * - the image is requested as soon as the panel is on screen. Two things decide that, and neither is
 *   a settle: the list passes `eager` for the rows the viewport intersects (`DexList.vue`), so a row
 *   the reader can see renders its `<img>` in the same frame it enters the window, and an
 *   `IntersectionObserver` (160px margin) covers the panels outside the list (the species hero, the
 *   evolution chain).
 *
 * The checkerboard is **not** the loading state. It is the failure state, and only that: it appears
 * when the file itself could not be loaded, which is the one case where the reader has to be told that
 * the sprite is not coming. A row whose sprite is merely still in flight shows its framed panel, and
 * by the time a row is in the viewport that flight is usually over, because the list warms the rows
 * ahead of the reader several screens deep (`src/sprite-preload.ts`, `DexList.vue`).
 *
 * What keeps a fling from flooding the browser is the windowed list (only the viewport's rows exist)
 * and `src/sprite-preload.ts` (bounded concurrency, one request per URL, the scroll window replaced as
 * it moves, and the remainder of the list warmed at idle).
 */
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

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
  /**
   * `true` when the slot is **on screen right now** and its image must therefore be in the DOM in
   * this frame, without waiting for an observer callback.
   *
   * The windowed list sets it for the rows the scroll viewport intersects; everywhere else the
   * observer below is what decides. This is the fix for a fling that showed a screenful of
   * checkerboards: `IntersectionObserver` notifications are delivered with a rendering update, and
   * during a continuous scroll they had not arrived for the rows that were already painted.
   */
  readonly eager?: boolean | undefined;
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

/** How far outside the viewport a panel counts as on screen, so it is ready as it scrolls in. */
const NEAR_MARGIN = '160px 0px';

/**
 * `true` once the panel is near the viewport, which is when its sprite is worth fetching.
 *
 * A browser without `IntersectionObserver` (jsdom, an old engine) never learns that it is visible,
 * and "never load" is not a useful default: there it is `true` from the first render, so the image
 * is part of the initial DOM rather than a second pass.
 */
const observed = ref(typeof IntersectionObserver === 'undefined');

/**
 * `true` when the image belongs in the DOM: the list says the row is on screen (`eager`), the
 * observer has seen the panel, or there is no observer to ask. It is a computed, so a row that
 * scrolls into view renders its `<img>` in the same render pass that puts the row there.
 */
const shouldLoad = computed(() => props.eager === true || observed.value);

/** `true` once the bitmap is in memory and paintable. */
const decoded = ref(false);

/** `true` when the file itself is missing, so the panel keeps a placeholder instead of a broken icon. */
const broken = ref(false);

/**
 * The `<img>` element, and whether the panel is waiting for its bytes. Declared before the watches
 * that read it.
 */
const image = ref<HTMLImageElement | null>(null);

// A new species is a new image: the old bitmap must not stand in for it.
watch(
  () => info.value?.front,
  async () => {
    decoded.value = false;
    broken.value = false;
    // A cached image can be complete before Vue attached the `load` listener (a row remounting over
    // a sprite the browser already holds): a missed event would leave the checker up over a bitmap
    // that is ready. The element is checked as soon as it exists, not on the next frame.
    await nextTick();
    if (image.value?.complete === true && image.value.naturalWidth > 0) {
      decoded.value = true;
    }
  },
);

/**
 * `decode()` is the promise that says the bitmap is ready. A browser without it (or a decode that
 * rejects because the image is broken) still gets a painted image: showing it is better than hiding
 * it forever.
 */
function onLoad(event: Event): void {
  const loaded = event.target;
  if (!(loaded instanceof HTMLImageElement) || typeof loaded.decode !== 'function') {
    decoded.value = true;
    return;
  }
  loaded.decode().then(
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
 * the request itself is the `<img>` the template renders once the panel is near the viewport.
 *
 * A test environment without `IntersectionObserver` (jsdom) loads immediately: the component has no
 * way to know it is visible, and "never load" is not a useful default.
 */
const root = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined' || root.value === null) {
    observed.value = true;
    return;
  }
  observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (entry === undefined || !entry.isIntersecting) {
        return;
      }
      observed.value = true;
      // the image is on its way: the visibility watch has done its job
      observer?.disconnect();
      observer = null;
    },
    { rootMargin: NEAR_MARGIN },
  );
  observer.observe(root.value);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

/**
 * A cached image can be complete before Vue attached the `load` listener (a remount of a row whose
 * sprite the browser already holds), and a missed event would leave the panel hidden forever. The
 * element is checked once on mount as well as on `load`.
 */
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
    <!-- The file could not be loaded: the checker says "this sprite is not coming". While the bytes are
         in flight the panel shows its own frame, not a checkerboard over a sprite that is on its way. -->
    <span v-else-if="broken" class="sprite-placeholder" aria-hidden="true"></span>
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

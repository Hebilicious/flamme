<script setup vapor lang="ts">
/**
 * The up arrow of the move browser: the previous move.
 *
 * It points up, and it is a square 44px target (`2.75rem`, the WCAG 2.5.8 minimum) with the circle
 * drawn by the border and the radius. It used to be a 40px box `rotate(60deg)` with the glyph
 * counter-rotated, which made the arrow point diagonally and the button read as broken; the
 * rotation is gone from the button **and** the glyph.
 *
 * The disabled state stays legible: the glyph keeps half its contrast and the groove softens, so the
 * reader can see that the control exists and is unavailable.
 */
defineProps<{ readonly disabled?: boolean }>();
defineEmits<{ readonly click: [] }>();
</script>

<template>
  <button
    type="button"
    class="page-button"
    data-testid="move-previous"
    aria-label="previous move"
    :disabled="disabled"
    @click="$emit('click')"
  >
    <span class="glyph">↑</span>
  </button>
</template>

<style scoped>
.page-button {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
  border: 3px groove var(--ink-soft);
  border-radius: 50%;
  background: none;
  color: var(--ink);
  font-family: var(--readout);
  font-size: 1.6rem;
  line-height: 1;
  cursor: pointer;
}
.glyph {
  text-shadow: var(--shell-light) -1px 1px;
}
.page-button:disabled {
  opacity: 0.5;
  cursor: default;
}
@media (hover: hover) and (pointer: fine) {
  .page-button:hover:enabled .glyph {
    text-shadow: none;
  }
  .page-button:hover:enabled {
    border-color: var(--key);
    background: var(--inset);
    color: var(--key);
  }
}
.page-button:active:enabled {
  transform: scale(0.97);
}
</style>

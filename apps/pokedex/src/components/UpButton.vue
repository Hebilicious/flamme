<script setup lang="ts">
/** The up arrow of the move browser. */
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
/* The original's arrow buttons: a 40px circle with a groove border, rotated 60deg, with the glyph
   counter-rotated so the arrow still points up or down. */
.page-button {
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  padding: 0;
  border: 3px groove var(--ink-faint);
  border-radius: 50%;
  background: none;
  color: var(--ink);
  font-family: var(--readout);
  font-size: 1.6rem;
  line-height: 1;
  cursor: pointer;
  transform: rotate(60deg);
}
.glyph {
  transform: rotate(-60deg);
  text-shadow: var(--shell-light) -1px 1px;
}
.page-button:disabled {
  opacity: 0.25;
  cursor: default;
}
</style>

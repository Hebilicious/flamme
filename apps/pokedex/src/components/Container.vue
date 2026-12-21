<script setup vapor lang="ts">
/**
 * The species screen's layout row: the data panel and the moves panel (the example's `Container`).
 * The React version discovers `Panel` children; Vue's slot API makes the arrangement explicit.
 *
 * On a desk the two panels sit side by side, divided by a heavy line — the clamshell's two halves,
 * which is what the original's middle hinge separates. On a phone they stack, because a 390px screen
 * cannot hold two columns of readouts. Neither arrangement changes the shell's geometry.
 *
 * ## The panels fit their content; the LCD is the one scroll container
 *
 * A panel used to be a fixed grid row with `overflow: auto` on its body, so a screen shorter than the
 * content produced two nested scroll regions inside the LCD, each clipping its own readouts (339px of
 * content in a 297px box in the species panel, 384px in 298px in the moves panel) with no affordance
 * and the prev/next slabs below the fold. This is the app's original model, applied everywhere: the
 * **LCD** scrolls (`+layout.vue`, with its styled scrollbar and a stable gutter) and a panel is
 * exactly as tall as what it holds.
 *
 * `flex: 1 0 auto` is what makes that true at both extremes: the row **grows** into the LCD when the
 * content is shorter (a tall window still fills the screen, and the moves panel's footer keeps its
 * pinned bottom edge), and it never **shrinks** below its content, so a short window overflows the
 * LCD instead of squashing a panel.
 */
</script>

<template>
  <div class="container">
    <slot />
  </div>
</template>

<style scoped>
.container {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
  grid-template-rows: auto;
  gap: 0;
  flex: 1 0 auto;
  min-height: auto;
}
@media (max-width: 48rem) {
  .container {
    grid-template-columns: minmax(0, 1fr);
    flex: 0 0 auto;
  }
}
</style>

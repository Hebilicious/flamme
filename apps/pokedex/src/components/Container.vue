<script setup lang="ts">
/**
 * The species screen's layout row: the data panel and the moves panel (the example's `Container`).
 * The React version discovers `Panel` children; Vue's slot API makes the arrangement explicit.
 *
 * On a desk the two panels sit side by side, divided by a heavy line — the clamshell's two halves,
 * which is what the original's middle hinge separates. On a phone they stack, because a 390px screen
 * cannot hold two columns of readouts. Neither arrangement changes the shell's geometry.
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
  /* One bounded row: a panel's content never stretches the row past the screen, so the panel that
     has less to say does not push its own footer below the fold. */
  grid-template-rows: minmax(0, 1fr);
  gap: 0;
  flex: 1 1 auto;
  min-height: 0;
}
/* Each half scrolls on its own when it has more readouts than fit, so both feet stay put. */
.container > * {
  min-height: 0;
  overflow: hidden;
}
@media (max-width: 48rem) {
  .container {
    grid-template-columns: minmax(0, 1fr);
    /* On a phone the two halves stack and the screen scrolls as one page: a nested scroll area per
       panel would be two scrollbars on a 390px screen. `flex: 0 0 auto` is what makes that true —
       with the desktop's `flex: 1 1 auto` the container is squeezed into the screen's height and the
       two auto rows shrink under their content, which draws the panels on top of each other. */
    grid-auto-rows: auto;
    flex: 0 0 auto;
    min-height: auto;
  }
  .container > * {
    overflow: visible;
  }
}
</style>

<script setup lang="ts">
/**
 * One of the two species-screen panels (`Panel side="left" | "right"` in the example).
 *
 * The panel is a region of the LCD with a black label strip at its top: the strip names what the
 * readouts under it mean ("species data", "moves") and holds the panel's controls — the star on the
 * data panel, the move paging arrows on the moves panel. The head is rendered whenever the panel has
 * a title or an action, so a bare panel (`ErrorPanel`) is not given a decoration it does not use.
 *
 * The body is **not** a scroll container. It was one (`overflow-y: auto`), and a screen shorter than
 * the readouts turned each panel into its own clipped scroller with no affordance: the LCD scrolls,
 * the panel fits its content (`Container.vue` has the measurements and the model).
 */
defineProps<{
  readonly side: 'left' | 'right';
  readonly id?: string;
  readonly title?: string;
}>();
</script>

<template>
  <section class="panel" :class="`panel-${side}`" :id="id">
    <p v-if="title !== undefined || $slots.actions" class="panel-head">
      <span class="panel-title device-label">{{ title ?? '' }}</span>
      <span class="panel-actions"><slot name="actions" /></span>
    </p>
    <div class="panel-body"><slot /></div>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0.5rem 0.6rem 0.75rem;
}
.panel-left {
  border-right: 3px solid rgb(0 0 0 / 45%);
}
.panel-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  min-height: 2.5rem;
  margin: 0 0 0.4rem;
  padding: 0.1rem 0.3rem 0.1rem 0.5rem;
  border: 3px solid var(--outline);
  border-radius: 3px;
  background: var(--outline);
  color: white;
}
.panel-title {
  font-size: 1.1rem;
  line-height: 1;
  letter-spacing: 0.1em;
}
.panel-actions {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.panel-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  /* No `overflow`: the panel is exactly as tall as its content (see `Container.vue`), and the LCD is
     the one scroll container. An `auto` body here was an inner scroll region that clipped the
     readouts with no affordance of its own. */
}
@media (max-width: 48rem) {
  .panel-left {
    border-right: none;
    border-bottom: 3px solid rgb(0 0 0 / 45%);
  }
}
</style>

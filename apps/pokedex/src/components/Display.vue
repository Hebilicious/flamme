<script setup vapor lang="ts">
/**
 * A text row of an LCD readout. The example's `Display` renders `message`; the evolution previews
 * also pass a child (the species name), so both a `message` prop and the default slot are supported.
 */
defineProps<{ readonly message?: string }>();
</script>

<template>
  <p class="display">
    <slot>{{ message }}</slot>
  </p>
</template>

<style scoped>
.display {
  margin: 0;
  font-family: var(--readout);
  font-size: 1.6rem;
  line-height: 1.1;
  letter-spacing: 0.06em;
  text-transform: capitalize;
}
</style>

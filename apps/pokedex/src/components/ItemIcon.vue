<script setup vapor lang="ts">
defineProps<{ readonly icon: number }>();
</script>
<template>
  <span
    aria-hidden="true"
    class="item-icon"
    :style="{
      backgroundPosition:
        'calc(var(--item-size, 40px) * ' +
        -(icon % 32) +
        ') calc(var(--item-size, 40px) * ' +
        -Math.floor(icon / 32) +
        ')',
    }"
  ></span>
</template>
<style scoped>
.item-icon {
  display: inline-block;
  flex: none;
  width: var(--item-size, 40px);
  height: var(--item-size, 40px);
  background: url('/items.webp') no-repeat;
  background-size: 3200% auto;
  image-rendering: pixelated;
  vertical-align: middle;
}
</style>

<script setup vapor lang="ts">
defineProps<{ text: string }>();
</script>

<template>
  <template v-for="(piece, i) in text.split('`')" :key="i"
    ><code v-if="i % 2">{{ piece }}</code><template v-else>{{ piece }}</template></template
  >
</template>
